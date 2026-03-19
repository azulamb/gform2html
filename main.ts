// ---- 型定義 ----

type FieldType =
  | "text"
  | "textarea"
  | "radio"
  | "checkbox"
  | "select"
  | "date"
  | "time"
  | "unknown";

interface FormField {
  id: string;
  entryId: string;
  label: string;
  type: FieldType;
  required: boolean;
  options: string[];
}

interface ParsedForm {
  title: string;
  description: string;
  actionUrl: string;
  fields: FormField[];
}

// ---- Google Forms の FB_PUBLIC_LOAD_DATA_ をパース ----

// deno-lint-ignore no-explicit-any
function extractFormData(html: string): any[] | null {
  // Google Forms は FB_PUBLIC_LOAD_DATA_ という変数にフォーム定義を埋め込んでいる
  const match = html.match(
    /FB_PUBLIC_LOAD_DATA_\s*=\s*(\[[\s\S]*?]);\s*<\/script>/,
  );
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

// deno-lint-ignore no-explicit-any
function resolveFieldType(rawType: number, item: any): FieldType {
  switch (rawType) {
    case 0:
      return "text";
    case 1:
      return "textarea";
    case 2:
      return "radio";
    case 3:
      return "checkbox";
    case 4:
      return "select";
    case 5:
      return "select"; // grid (簡易対応)
    case 9:
      return "date";
    case 10:
      return "time";
    default:
      return "unknown";
  }
}

// deno-lint-ignore no-explicit-any
function parseFormData(data: any[]): ParsedForm {
  // data[1][8]  = フォームタイトル等のメタ情報
  // data[1][1]  = フォームタイトル
  // data[1][0]  = フォームの説明
  // data[1][10] = 質問リスト
  const meta = data[1];
  const title: string = meta[8]?.[0] ?? meta[1] ?? "フォーム";
  const description: string = meta[0] ?? "";
  const rawFields = meta[1] as any[][]; // 質問配列

  const fields: FormField[] = [];

  for (const item of rawFields) {
    // item[0] = 質問ID, item[1] = ラベル, item[3] = 質問の詳細配列
    const label: string = item[1] ?? "";
    const detailArr = item[4]; // [[entryId, options, type, ...]]
    if (!Array.isArray(detailArr) || detailArr.length === 0) continue;

    for (const detail of detailArr) {
      const entryId: string = String(detail[0]);
      const rawType: number = detail[3] ?? 0;
      const required: boolean = item[4]?.[0]?.[4] === 1 || detail[4] === 1;
      const rawOptions: any[][] = detail[1] ?? [];
      const options: string[] = rawOptions.map((o: any[]) => String(o[0]));
      const fieldType = resolveFieldType(rawType, item);

      fields.push({
        id: `entry_${entryId}`,
        entryId,
        label,
        type: fieldType,
        required,
        options,
      });
    }
  }

  // action URLのベース（実際の送信先）
  const formId: string = data[1][14] ?? "";
  const actionUrl = formId
    ? `https://docs.google.com/forms/d/e/${formId}/formResponse`
    : "";

  return { title, description, actionUrl, fields };
}

// ---- HTMLフォーム生成 ----

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderField(field: FormField): string {
  const req = field.required ? ' <span aria-hidden="true">*</span>' : "";
  const requiredAttr = field.required ? " required" : "";
  const nameAttr = `name="entry.${field.entryId}"`;
  const idAttr = `id="${field.id}"`;

  let input = "";

  switch (field.type) {
    case "text":
      input = `<input type="text" ${idAttr} ${nameAttr}${requiredAttr}>`;
      break;

    case "textarea":
      input =
        `<textarea ${idAttr} ${nameAttr} rows="4"${requiredAttr}></textarea>`;
      break;

    case "radio":
      input = field.options
        .map(
          (opt) =>
            `  <label><input type="radio" ${nameAttr} value="${
              escapeHtml(opt)
            }"${requiredAttr}> ${escapeHtml(opt)}</label>`,
        )
        .join("\n");
      break;

    case "checkbox":
      input = field.options
        .map(
          (opt) =>
            `  <label><input type="checkbox" name="entry.${field.entryId}" value="${
              escapeHtml(opt)
            }"> ${escapeHtml(opt)}</label>`,
        )
        .join("\n");
      break;

    case "select":
      input = `<select ${idAttr} ${nameAttr}${requiredAttr}>\n` +
        `  <option value="">-- 選択 --</option>\n` +
        field.options
          .map((opt) =>
            `  <option value="${escapeHtml(opt)}">${escapeHtml(opt)}</option>`
          )
          .join("\n") +
        `\n</select>`;
      break;

    case "date":
      input = `<input type="date" ${idAttr} ${nameAttr}${requiredAttr}>`;
      break;

    case "time":
      input = `<input type="time" ${idAttr} ${nameAttr}${requiredAttr}>`;
      break;

    default:
      input = `<!-- unknown field type -->`;
  }

  return `
  <label for="${field.id}">${escapeHtml(field.label)}${req}</label>
  ${input}`;
}

function renderForm(form: ParsedForm): string {
  const fieldsHtml = form.fields.map(renderField).join("\n");

  return `<form action="${
    escapeHtml(form.actionUrl)
  }" method="POST" target="_blank">${fieldsHtml}

  <button type="submit">送信</button>
</form>`;
}

// ---- メイン ----

async function main() {
  const url = Deno.args[0];

  if (!url) {
    console.error("使用方法: deno run --allow-net main.ts <GoogleフォームURL>");
    Deno.exit(1);
  }

  // viewform URL に統一
  const viewUrl = url.includes("viewform")
    ? url
    : url.replace(/\/?$/, "/viewform");

  let html: string;
  try {
    const res = await fetch(viewUrl, {
      headers: { "User-Agent": "Mozilla/5.0" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    html = await res.text();
  } catch (e) {
    console.error(`フォームの取得に失敗しました: ${e}`);
    Deno.exit(1);
  }

  const rawData = extractFormData(html);
  if (!rawData) {
    console.error(
      "フォームデータを抽出できませんでした。URLが正しいか、フォームが公開されているか確認してください。",
    );
    Deno.exit(1);
  }

  const form = parseFormData(rawData);
  console.log(renderForm(form));
}

main();
