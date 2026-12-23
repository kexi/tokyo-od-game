import { bcp47, getLocale, t } from "../i18n";
import { formatYen } from "../i18n/format";
import { lawRef, pointsText, violationName } from "../i18n/law";
import type { ViolationKind, ViolationRecord } from "./traffic";

export type TicketData = {
  /** 違反記録一覧（青切符または赤切符の対象） */
  violations: readonly ViolationRecord[];
  /** 告知書番号（例: 第 A123456 号 / 第 R654321 号） */
  ticketNumber?: string;
  /** 本籍（都道府県等） */
  driverDomicile?: string;
  /** 氏名 */
  driverName?: string;
  /** 生年月日（元号または西暦表記） */
  driverBirth?: string;
  /** 住所 / 住居 */
  driverAddress?: string;
  /** 職業 */
  driverOccupation?: string;
  /** 免許証番号（架空） */
  licenseNumber?: string;
  /** 免許の種類（普通 など） */
  licenseType?: string;
  /** 免許有効期限 */
  licenseExpiry?: string;
  /** 車両の種類（普通乗用 など） */
  vehicleType?: string;
  /** 車両番号（ナンバープレート表記） */
  plateNumber?: string;
  /** 車両通称名 */
  vehicleModel?: string;
  /** 告知警察官の所属・階級・氏名 */
  officerRank?: string;
  officerName?: string;
  officerStation?: string;
  /** 出頭期日・場所 */
  appearanceDate?: string;
  appearancePlace?: string;
  /** 納付期限 */
  paymentDeadline?: string;
};

/**
 * 反則行為の種別（反則告知書式チェックボックス再現用）: 行ごとの番号・名前・条文と、その行に当たる違反の kind。
 * 「その他」（kinds が空の行）は、ほかのどの行にも当たらない違反。`soleKind` のある行は、当たった記録が全て
 * その kind のとき `soleLabel` と書く。Why data and not a predicate per row: the Mac build reads this table
 * at build time (native/TicketRules.cmake), and a row's kinds listed once cannot drift from a second list of
 * the handled kinds for「その他」.
 */
export const TICKET_ROWS = [
  { id: "speed", code: "01", label: "速度超過", article: "道交法22", kinds: ["speed"] },
  // 信号無視（点滅） is the same article and row; the row is named for what was booked (施行令
  // 別表第六 names the two apart). How a real 告知書 prints the 点滅 case was not checked.
  {
    id: "signal",
    code: "02",
    label: "信号無視（赤色等）",
    article: "道交法7",
    kinds: ["signal", "signalFlashing"],
    soleKind: "signalFlashing",
    soleLabel: "信号無視（点滅）",
  },
  { id: "stopSign", code: "03", label: "一時不停止等", article: "道交法43", kinds: ["stopSign"] },
  {
    id: "noEntry",
    code: "04",
    label: "通行禁止違反",
    article: "道交法8-1",
    kinds: ["noEntry", "turnBan", "closedRoad"],
  },
  {
    id: "pedestrian",
    code: "05",
    label: "横断歩行者等妨害",
    article: "道交法38",
    kinds: ["pedestrianCrossing"],
  },
  {
    id: "phone",
    code: "06",
    label: "携帯電話使用等",
    article: "道交法71-5-5",
    kinds: ["phone", "phoneDanger"],
  },
  { id: "seatBelt", code: "07", label: "座席ベルト装着義務", article: "道交法71-3", kinds: ["seatBelt"] },
  { id: "laneChange", code: "08", label: "進路変更禁止違反", article: "道交法26の2", kinds: ["laneChange"] },
  {
    id: "laneUse",
    code: "09",
    label: "車両通行帯違反",
    article: "道交法20",
    kinds: ["laneUse", "laneDirection"],
  },
  {
    id: "parking",
    code: "10",
    label: "放置駐車違反",
    article: "道交法45",
    kinds: ["parking", "parkingNoStop"],
  },
  { id: "safeDriving", code: "11", label: "安全運転義務違反", article: "道交法70", kinds: ["safeDriving"] },
  // 高速自動車国道等の特例（第4章の2）: 本線車道での転回・後退、駐停車、合流の妨害、出入の方法。
  // 逆走は通行区分違反（第17条）なので「その他」に入る。
  {
    id: "expressway",
    code: "12",
    label: "高速自動車国道等違反",
    article: "道交法75の5〜75の8",
    kinds: ["xwCrossing", "xwStopping", "xwMergeObstruct", "xwRampMethod"],
  },
  // 第18条第3項（令和8年4月1日施行）: 車道の自転車の右側を、間隔に応じた安全な速度でなく通過した。
  // Why a row of its own and not「その他」: the game books it as a 反則行為 of its own name (施行令
  // 別表第二・第六), new enough that a real form's printed boxes were not checked.
  {
    id: "sidePassing",
    code: "13",
    label: "歩行者等側方安全通過義務違反",
    article: "道交法18-3",
    kinds: ["sidePassing"],
  },
  { id: "other", code: "99", label: "その他反則行為", article: "道交法各条", kinds: [] },
] as const;

interface TicketRow {
  readonly id: string;
  readonly code: string;
  readonly label: string;
  readonly article: string;
  readonly kinds: readonly ViolationKind[];
  readonly soleKind?: ViolationKind;
  readonly soleLabel?: string;
}

/**
 * TICKET_ROWS as the form reads it: a kind spelt wrong in the table fails the type check here. Why not
 * `satisfies` on the table itself: the Mac build finds the table's end by its `] as const;` line.
 */
const ROWS: readonly TicketRow[] = TICKET_ROWS;

/** Whether `v` is ticked in `row`: one of its kinds, or (「その他」) a kind no other row has. */
function rowMatches(row: TicketRow, v: ViolationRecord): boolean {
  if (row.kinds.length > 0) return row.kinds.includes(v.kind);
  return !ROWS.some((other) => other.kinds.includes(v.kind));
}

/** The row's name for the records it matched (`soleLabel` when every one is its `soleKind`). */
function rowLabel(row: TicketRow, matched: readonly ViolationRecord[]): string {
  if (row.soleKind === undefined || row.soleLabel === undefined) return row.label;
  const isSoleOnly = matched.length > 0 && matched.every((v) => v.kind === row.soleKind);
  return isSoleOnly ? row.soleLabel : row.label;
}

/**
 * 様式の活字（見出し・欄の名前・納付書と出頭通知票の文）と、記入の型。{name} は埋める値。Why one table:
 * the Mac build draws the same form from these words (native/TicketRules.cmake reads each key), so they
 * are written once.
 */
export const TICKET_TEXT = {
  formNumberBlue: "（道路交通法施行規則 別記様式第25）",
  formNumberRed: "（事件迅速処理共用書式）",
  titleBlue: "交通反則告知書（兼 免許証保管証）",
  titleRed: "告知票（兼 免許証保管証）",
  subtitleBlue: "道路交通法第126条の規定による告知",
  subtitleRed: "交通事件原票・告知票（刑事手続）",
  numberLabel: "告知番号",
  number: "第 {mark}-{num} 号",
  markBlue: "青",
  markRed: "赤",
  badgeBlue: "青切符",
  badgeRed: "赤切符",
  nameLabel: "氏名",
  birthLabel: "生年月日",
  domicileLabel: "本籍",
  addressLabel: "住居",
  occupationLabel: "職業",
  licenseNumberLabel: "免許証番号",
  licenseTypeLabel: "免許の種類",
  licenseExpiryLabel: "有効期限",
  vehicleTypeLabel: "車両等の種類",
  plateLabel: "番号標等の表示",
  modelLabel: "通称名",
  clockLabel: "違反日時",
  placeLabel: "違反場所",
  clockAbout: "{clock} 頃",
  kindsHeading: "反則行為の種別（該当項目にチェック）",
  kindsNote: "※ 道路交通法施行令別表第2参照",
  checked: "☑",
  unchecked: "□",
  speedMeasured: "{kmh} km/h（{limit}：{over}km/h超過）",
  speedPosted: "{limit}km/h制限",
  speedStatutory: "法定",
  detailHeading: "現認・告知された具体的違反事実及び適用条文",
  columnName: "違反行為の種別 / 態様",
  columnArticle: "適用条文",
  columnPoints: "基礎点数",
  columnFineBlue: "反則金額",
  columnFineRed: "罰則等の種別",
  points: "{points} 点",
  yen: "¥{amount}",
  fineCriminal: "非反則（裁判手続）",
  total: "合計",
  totalCriminal: "非反則（刑事手続）",
  statementTitle: "供述書（任意）",
  statementNote: "※ 署名押印（指印）は任意であり、強制されるものではありません。",
  statementText: "上記の日時、場所において告知された違反事実について間違いありません。",
  signLabel: "供述者署名:",
  fingerprint: "（指印・印）",
  appearPlaceLabel: "出頭指定先:",
  appearDateLabel: "出頭期日:",
  noticeDateLabel: "告知日:",
  stationLabel: "所属:",
  officerLabel: "告知者:",
  seal: "之印",
  perforation: "┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈",
  redTag: "刑事事件手続",
  redFormNumber: "（交通部・検察庁送致用）",
  redSlipTitle: "出頭通知票・手続案内書（非反則行為）",
  redWarning:
    "【重要】この違反は交通反則通告制度（反則金仮納付）の適用対象外です。銀行等の窓口での納付はできません。",
  redPlaceLabel: "指定出頭場所",
  redDateLabel: "出頭期日・時間",
  redDate: "後日送付される「呼出通知書（指定日時）」による",
  redGuideLabel: "刑事手続及び行政処分等の案内",
  redGuide:
    "検察庁または家庭裁判所・簡易裁判所において略式命令または公判審理の手続が行われ、確定後に罰金等の納付となります。また、累積点数が行政処分の基準に達した場合は公安委員会より処分通知書（免許停止・取消等）が別途交付されます。",
  blueTag: "反則金仮納付書",
  blueFormNumber: "（歳入代理店用）",
  blueSlipTitle: "交通反則金 仮納付書（兼 領収証書受領票）",
  amountLabel: "納付金額合計（円）",
  deadlineLabel: "仮納付期限",
  agentLabel: "納付取扱機関",
  agent: "歳入代理店（全国の銀行・信用金庫・郵便局窓口）",
  barcodeLabel: "収納バーコード・納付記号",
  barcode: "||| | |||| || ||||| |||| ||| ||||| || |",
  barcodeNumber: "99820-0482-1084-3",
  instructionLabel: "教示（留意事項）",
  instruction:
    "本納付書により納付期限内に仮納付したときは、公訴を提起されず、家庭裁判所の審判に付されません（道路交通法第128条第2項・第129条）。期日を過ぎた場合は通告センターへ出頭して本通告を受ける必要があります。コンビニエンスストアでの納付はできません。",
} as const;

/**
 * 記入欄の架空の既定値（TicketData で渡されない欄）。出頭場所は青と赤で違う。Why not the real offices' names
 * and addresses: the game names no real organisation on its documents; the generic names are what the
 * forms' field means.
 */
export const TICKET_DEFAULTS = {
  place: "東京都内一般道路",
  clock: "令和8年10月4日 11:30",
  noticeDate: "令和8年10月4日",
  driverDomicile: "東京都",
  driverName: "運転者（本ゲームプレイヤー）",
  driverBirth: "平成10年5月15日生",
  driverAddress: "（免許証記載の住所のとおり）",
  driverOccupation: "会社員",
  licenseNumber: "第 302612345678 号",
  licenseType: "普通（一種）",
  licenseExpiry: "令和11年06月15日まで有効",
  vehicleType: "普通乗用自動車",
  plateNumber: "品川 330 さ 12-34",
  vehicleModel: "自家用乗用",
  officerStation: "交通機動隊",
  officerRank: "警部補",
  officerName: "本田",
  appearanceDate: "告知の日の翌日から起算して7日以内",
  appearancePlaceBlue: "交通反則通告センター（告知書の案内による）",
  appearancePlaceRed: "検察庁・簡易裁判所（後日の呼出状で指定）",
  paymentDeadline: "告知の日の翌日から起算して7日以内（納付窓口）",
} as const;

/** 制限速度の分からない速度超過は、この法定速度（km/h、一般道の普通車）を基準に超過を書く。 */
export const TICKET_STATUTORY_KMH = 60;

/** `template` with each {name} replaced by `params[name]`. */
function fillText(template: string, params: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => String(params[name] ?? whole));
}

/**
 * 告知書の通し番号（架空）を生成する。
 */
function generateTicketCode(isRed: boolean): string {
  const mark = isRed ? TICKET_TEXT.markRed : TICKET_TEXT.markBlue;
  const num = Math.floor(100000 + Math.random() * 900000);
  return fillText(TICKET_TEXT.number, { mark, num });
}

/**
 * Entries come from map data (OpenStreetMap junction and town names) and the records; the form is
 * set as innerHTML, so every one is escaped. Why not building it with DOM nodes: the ruled layout
 * is far easier to read and keep as one template.
 */
const esc = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );

/**
 * 違反切符（青切符・赤切符）の HTML 文字列を生成する。
 */
export function renderTicketHtml(data: TicketData): string {
  const violations = data.violations;
  const isRed = violations.some((v) => v.fine === null);

  const totalPoints = violations.reduce((sum, v) => sum + v.points, 0);
  const totalFine = isRed ? null : violations.reduce((sum, v) => sum + (v.fine ?? 0), 0);

  const firstV = violations[0];
  const violationPlace = esc(firstV?.context?.place ?? TICKET_DEFAULTS.place);
  const violationClock = esc(firstV?.context?.clock ?? TICKET_DEFAULTS.clock);

  // 速度超過の具体的な測定値（km/h）
  const speedV = violations.find((v) => v.kind === "speed");
  const hasSpeedMeasurement = speedV?.context?.kmh !== undefined;
  const speedDetail =
    hasSpeedMeasurement && speedV?.context
      ? fillText(TICKET_TEXT.speedMeasured, {
          kmh: Math.round(speedV.context.kmh),
          limit: speedV.context.limit
            ? fillText(TICKET_TEXT.speedPosted, { limit: speedV.context.limit })
            : TICKET_TEXT.speedStatutory,
          over: Math.round(speedV.context.kmh - (speedV.context.limit ?? TICKET_STATUTORY_KMH)),
        })
      : esc(speedV?.label.replace("速度超過（", "").replace("）", "") ?? "");

  const ticketNo = esc(data.ticketNumber ?? generateTicketCode(isRed));
  const driverDomicile = esc(data.driverDomicile ?? TICKET_DEFAULTS.driverDomicile);
  const driverName = esc(data.driverName ?? TICKET_DEFAULTS.driverName);
  const driverBirth = esc(data.driverBirth ?? TICKET_DEFAULTS.driverBirth);
  const driverAddress = esc(data.driverAddress ?? TICKET_DEFAULTS.driverAddress);
  const driverOccupation = esc(data.driverOccupation ?? TICKET_DEFAULTS.driverOccupation);
  const licenseNumber = esc(data.licenseNumber ?? TICKET_DEFAULTS.licenseNumber);
  const licenseType = esc(data.licenseType ?? TICKET_DEFAULTS.licenseType);
  const licenseExpiry = esc(data.licenseExpiry ?? TICKET_DEFAULTS.licenseExpiry);
  const vehicleType = esc(data.vehicleType ?? TICKET_DEFAULTS.vehicleType);
  const plateNumber = esc(data.plateNumber ?? TICKET_DEFAULTS.plateNumber);
  const vehicleModel = esc(data.vehicleModel ?? TICKET_DEFAULTS.vehicleModel);
  const officerStation = esc(data.officerStation ?? TICKET_DEFAULTS.officerStation);
  const officerRank = esc(data.officerRank ?? TICKET_DEFAULTS.officerRank);
  const officerName = esc(data.officerName ?? TICKET_DEFAULTS.officerName);
  const appearanceDate = esc(data.appearanceDate ?? TICKET_DEFAULTS.appearanceDate);
  const appearancePlace = esc(
    data.appearancePlace ??
      (isRed ? TICKET_DEFAULTS.appearancePlaceRed : TICKET_DEFAULTS.appearancePlaceBlue),
  );
  const paymentDeadline = esc(data.paymentDeadline ?? TICKET_DEFAULTS.paymentDeadline);

  // 書式タイトル・番号
  const formNumber = isRed ? TICKET_TEXT.formNumberRed : TICKET_TEXT.formNumberBlue;
  const headerTitle = isRed ? TICKET_TEXT.titleRed : TICKET_TEXT.titleBlue;
  const headerSubTitle = isRed ? TICKET_TEXT.subtitleRed : TICKET_TEXT.subtitleBlue;

  // チェックボックス欄の生成
  const checklistHtml = ROWS.map((entry) => {
    const matched = violations.filter((v) => rowMatches(entry, v));
    const isChecked = matched.length > 0;
    const label = rowLabel(entry, matched);
    const checkMark = isChecked ? TICKET_TEXT.checked : TICKET_TEXT.unchecked;
    const highlightClass = isChecked ? "item-checked" : "";
    let extraNote = "";
    const isSpeedChecked = isChecked && entry.id === "speed" && speedDetail;
    if (isSpeedChecked) {
      extraNote = ` <span class="handwritten highlight-text">[${speedDetail}]</span>`;
    }
    return `
      <div class="chk-item ${highlightClass}">
        <span class="chk-code">${entry.code}</span>
        <span class="chk-box">${checkMark}</span>
        <span class="chk-label">${label}</span>
        <span class="chk-art">(${entry.article})</span>${extraNote}
      </div>
    `;
  }).join("");

  // 違反具体内容・適用条文一覧
  const violationRowsHtml = violations
    .map((v) => {
      const hasDetail = Boolean(v.context?.detail);
      const detailText = hasDetail ? `（${esc(v.context?.detail ?? "")}）` : "";
      return `
      <tr class="v-row">
        <td class="v-name handwritten">${esc(v.label)}${detailText}</td>
        <td class="v-art">${esc(v.article)}</td>
        <td class="v-pts handwritten">${fillText(TICKET_TEXT.points, { points: v.points })}</td>
        <td class="v-fine handwritten">${v.fine !== null ? fillText(TICKET_TEXT.yen, { amount: v.fine.toLocaleString() }) : TICKET_TEXT.fineCriminal}</td>
      </tr>
    `;
    })
    .join("");

  // 納付書・出頭票部分（青切符なら納付書、赤切符なら出頭通告）
  const paymentSectionHtml = isRed
    ? `
      <div class="ticket-slip-section ticket-red-notice">
        <div class="slip-perforation">
          <span class="perforation-text">${TICKET_TEXT.perforation}</span>
        </div>
        <div class="slip-header">
          <div class="slip-badge-group">
            <span class="slip-tag badge-red">${TICKET_TEXT.redTag}</span>
            <span class="slip-form-no">${TICKET_TEXT.redFormNumber}</span>
          </div>
          <span class="slip-title">${TICKET_TEXT.redSlipTitle}</span>
        </div>
        <div class="slip-body">
          <p class="slip-warn">${TICKET_TEXT.redWarning}</p>
          <div class="slip-grid">
            <div class="slip-cell">
              <span class="c-lbl">${TICKET_TEXT.redPlaceLabel}</span>
              <span class="c-val handwritten">${appearancePlace}</span>
            </div>
            <div class="slip-cell">
              <span class="c-lbl">${TICKET_TEXT.redDateLabel}</span>
              <span class="c-val handwritten">${TICKET_TEXT.redDate}</span>
            </div>
            <div class="slip-cell full">
              <span class="c-lbl">${TICKET_TEXT.redGuideLabel}</span>
              <span class="c-val slip-desc-text">
                ${TICKET_TEXT.redGuide}
              </span>
            </div>
          </div>
        </div>
      </div>
    `
    : `
      <div class="ticket-slip-section ticket-blue-slip">
        <div class="slip-perforation">
          <span class="perforation-text">${TICKET_TEXT.perforation}</span>
        </div>
        <div class="slip-header">
          <div class="slip-badge-group">
            <span class="slip-tag badge-blue">${TICKET_TEXT.blueTag}</span>
            <span class="slip-form-no">${TICKET_TEXT.blueFormNumber}</span>
          </div>
          <span class="slip-title">${TICKET_TEXT.blueSlipTitle}</span>
        </div>
        <div class="slip-body">
          <div class="slip-grid">
            <div class="slip-cell amount-cell">
              <span class="c-lbl">${TICKET_TEXT.amountLabel}</span>
              <span class="c-val slip-amount handwritten">${fillText(TICKET_TEXT.yen, { amount: (totalFine ?? 0).toLocaleString() })}</span>
            </div>
            <div class="slip-cell">
              <span class="c-lbl">${TICKET_TEXT.deadlineLabel}</span>
              <span class="c-val handwritten">${paymentDeadline}</span>
            </div>
            <div class="slip-cell">
              <span class="c-lbl">${TICKET_TEXT.agentLabel}</span>
              <span class="c-val">${TICKET_TEXT.agent}</span>
            </div>
            <div class="slip-cell">
              <span class="c-lbl">${TICKET_TEXT.barcodeLabel}</span>
              <div class="slip-barcode-area">
                <span class="dummy-barcode">${TICKET_TEXT.barcode}</span>
                <span class="barcode-num handwritten">${TICKET_TEXT.barcodeNumber}</span>
              </div>
            </div>
            <div class="slip-cell full">
              <span class="c-lbl">${TICKET_TEXT.instructionLabel}</span>
              <span class="c-val slip-desc-text">
                ${TICKET_TEXT.instruction}
              </span>
            </div>
          </div>
        </div>
      </div>
    `;

  return `
    <div class="ticket-document ${isRed ? "ticket-red" : "ticket-blue"}">
      <div class="ticket-paper">
        <!-- カーボン紙ヘッダー部 -->
        <div class="t-head">
          <div class="t-top-row">
            <div class="t-form-meta">
              <span class="t-form-no">${formNumber}</span>
              <span class="t-form-sub">${headerSubTitle}</span>
            </div>
            <div class="t-top-right">
              <div class="t-ticket-no-box">
                <span class="t-code-lbl">${TICKET_TEXT.numberLabel}</span>
                <strong class="t-code-val handwritten">${ticketNo}</strong>
              </div>
              <span class="t-badge ${isRed ? "badge-red" : "badge-blue"}">${isRed ? TICKET_TEXT.badgeRed : TICKET_TEXT.badgeBlue}</span>
            </div>
          </div>
          <h3 class="t-main-title">${headerTitle}</h3>
        </div>

        <!-- 書式グリッド（二重枠・罫線区切り） -->
        <div class="t-grid-container">
          <!-- 1段目: 氏名・生年月日・本籍 -->
          <div class="t-row">
            <div class="t-cell lbl col-lbl"><span class="v-text">${TICKET_TEXT.nameLabel}</span></div>
            <div class="t-cell val col-name handwritten driver-name">${driverName}</div>
            <div class="t-cell lbl col-lbl"><span class="v-text">${TICKET_TEXT.birthLabel}</span></div>
            <div class="t-cell val col-birth handwritten">${driverBirth}</div>
            <div class="t-cell lbl col-lbl-sm"><span class="v-text">${TICKET_TEXT.domicileLabel}</span></div>
            <div class="t-cell val col-domicile handwritten">${driverDomicile}</div>
          </div>

          <!-- 2段目: 住居・職業 -->
          <div class="t-row">
            <div class="t-cell lbl col-lbl"><span class="v-text">${TICKET_TEXT.addressLabel}</span></div>
            <div class="t-cell val col-addr handwritten">${driverAddress}</div>
            <div class="t-cell lbl col-lbl-sm"><span class="v-text">${TICKET_TEXT.occupationLabel}</span></div>
            <div class="t-cell val col-occ handwritten">${driverOccupation}</div>
          </div>

          <!-- 3段目: 免許証番号・免許種類・有効期限 -->
          <div class="t-row">
            <div class="t-cell lbl col-lbl"><span class="v-text">${TICKET_TEXT.licenseNumberLabel}</span></div>
            <div class="t-cell val col-lic-no handwritten">${licenseNumber}</div>
            <div class="t-cell lbl col-lbl"><span class="v-text">${TICKET_TEXT.licenseTypeLabel}</span></div>
            <div class="t-cell val col-lic-type handwritten">${licenseType}</div>
            <div class="t-cell lbl col-lbl-sm"><span class="v-text">${TICKET_TEXT.licenseExpiryLabel}</span></div>
            <div class="t-cell val col-lic-exp handwritten">${licenseExpiry}</div>
          </div>

          <!-- 4段目: 車両の種類・登録番号・通称名 -->
          <div class="t-row">
            <div class="t-cell lbl col-lbl"><span class="v-text">${TICKET_TEXT.vehicleTypeLabel}</span></div>
            <div class="t-cell val col-veh-type handwritten">${vehicleType}</div>
            <div class="t-cell lbl col-lbl"><span class="v-text">${TICKET_TEXT.plateLabel}</span></div>
            <div class="t-cell val col-veh-plate handwritten vehicle-plate">${plateNumber}</div>
            <div class="t-cell lbl col-lbl-sm"><span class="v-text">${TICKET_TEXT.modelLabel}</span></div>
            <div class="t-cell val col-veh-model handwritten">${vehicleModel}</div>
          </div>

          <!-- 5段目: 違反日時・場所 -->
          <div class="t-row">
            <div class="t-cell lbl col-lbl"><span class="v-text">${TICKET_TEXT.clockLabel}</span></div>
            <div class="t-cell val col-clock handwritten">${fillText(TICKET_TEXT.clockAbout, { clock: violationClock })}</div>
            <div class="t-cell lbl col-lbl"><span class="v-text">${TICKET_TEXT.placeLabel}</span></div>
            <div class="t-cell val col-place handwritten place-val">${violationPlace}</div>
          </div>

          <!-- 反則行為の種別 チェックボックス -->
          <div class="t-section-hdr">
            <span>${TICKET_TEXT.kindsHeading}</span>
            <span class="hdr-sub-note">${TICKET_TEXT.kindsNote}</span>
          </div>
          <div class="t-chk-grid">
            ${checklistHtml}
          </div>

          <!-- 告知違反内容一覧テーブル -->
          <div class="t-section-hdr">
            <span>${TICKET_TEXT.detailHeading}</span>
          </div>
          <table class="t-detail-tbl">
            <thead>
              <tr>
                <th class="th-name">${TICKET_TEXT.columnName}</th>
                <th class="th-art">${TICKET_TEXT.columnArticle}</th>
                <th class="th-pts">${TICKET_TEXT.columnPoints}</th>
                <th class="th-fine">${isRed ? TICKET_TEXT.columnFineRed : TICKET_TEXT.columnFineBlue}</th>
              </tr>
            </thead>
            <tbody>
              ${violationRowsHtml}
            </tbody>
            <tfoot>
              <tr class="t-foot-total">
                <td colspan="2" class="total-lbl">${TICKET_TEXT.total}</td>
                <td class="total-pts handwritten">${fillText(TICKET_TEXT.points, { points: `<strong>${totalPoints}</strong>` })}</td>
                <td class="total-fine handwritten"><strong>${totalFine !== null ? fillText(TICKET_TEXT.yen, { amount: totalFine.toLocaleString() }) : TICKET_TEXT.totalCriminal}</strong></td>
              </tr>
            </tfoot>
          </table>

          <!-- 供述書（自認・署名押印）欄 & 告知者情報欄 -->
          <div class="t-row t-row-statement-officer">
            <!-- 左: 供述書欄 -->
            <div class="t-col-statement">
              <div class="statement-hdr">
                <span>${TICKET_TEXT.statementTitle}</span>
                <span class="statement-note">${TICKET_TEXT.statementNote}</span>
              </div>
              <div class="statement-body">
                <p class="statement-text">${TICKET_TEXT.statementText}</p>
                <div class="statement-sign-row">
                  <span class="sign-lbl">${TICKET_TEXT.signLabel}</span>
                  <span class="sign-val handwritten driver-name">${driverName}</span>
                  <div class="statement-fingerprint-box">
                    <span class="fingerprint-guide">${TICKET_TEXT.fingerprint}</span>
                    <span class="stamp-fingerprint"></span>
                  </div>
                </div>
              </div>
            </div>

            <!-- 右: 告知警察官・出頭指定欄 -->
            <div class="t-col-officer">
              <div class="officer-sub-row">
                <span class="officer-lbl">${TICKET_TEXT.appearPlaceLabel}</span>
                <span class="officer-val handwritten">${appearancePlace}</span>
              </div>
              <div class="officer-sub-row">
                <span class="officer-lbl">${TICKET_TEXT.appearDateLabel}</span>
                <span class="officer-val handwritten">${appearanceDate}</span>
              </div>
              <div class="officer-main-block">
                <div class="officer-meta">
                  <div>${TICKET_TEXT.noticeDateLabel} <span class="handwritten">${violationClock.split(" ")[0] ?? TICKET_DEFAULTS.noticeDate}</span></div>
                  <div>${TICKET_TEXT.stationLabel} <span>${officerStation}</span></div>
                  <div>${TICKET_TEXT.officerLabel} <span>${officerRank}</span> <strong class="handwritten officer-name">${officerName}</strong></div>
                </div>
                <!-- 警察官個人印鑑（角印） -->
                <div class="officer-seal">
                  <span class="seal-inner">
                    <span class="seal-top">${officerName}</span>
                    <span class="seal-bot">${TICKET_TEXT.seal}</span>
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 納付書 or 赤切符注記 -->
        ${paymentSectionHtml}
      </div>
    </div>
  `;
}

/**
 * The ticket in a sentence or two for players who don't read Japanese: what the document is, each
 * offense with its law, points and fine, the total, and how to pay (or that a court will summon
 * them). Empty in Japanese, where the form says it all.
 *
 * Why not translate the form itself: it reproduces a real official form (別記様式第25 / the red
 * 共用書式); translated, it would show a document that doesn't exist. The form stays as printed and
 * this box sits above it.
 */
export function renderTicketSummaryHtml(violations: readonly ViolationRecord[]): string {
  if (getLocale() === "ja") return "";
  const isRed = violations.some((v) => v.fine === null);
  const totalPoints = violations.reduce((sum, v) => sum + v.points, 0);
  const totalFine = violations.reduce((sum, v) => sum + (v.fine ?? 0), 0);
  const items = violations
    .map((v) => {
      const fine =
        v.fine === null ? t("ticket.fineCourt") : v.fine === 0 ? t("ticket.fineNone") : formatYen(v.fine);
      const line = t("ticket.item", {
        name: violationName(v.label),
        law: lawRef(v.article),
        points: pointsText(v.points),
        fine,
      });
      return `<li>${esc(line)}</li>`;
    })
    .join("");
  const total = isRed
    ? t("ticket.totalRed", { points: pointsText(totalPoints) })
    : t("ticket.totalBlue", { points: pointsText(totalPoints), fine: formatYen(totalFine) });
  return `
    <aside class="ticket-summary ${isRed ? "ticket-summary-red" : "ticket-summary-blue"}" lang="${bcp47()}">
      <h3>${esc(t(isRed ? "ticket.summaryHeadingRed" : "ticket.summaryHeadingBlue"))}</h3>
      <p>${esc(t(isRed ? "ticket.whatRed" : "ticket.whatBlue"))}</p>
      <ul aria-label="${esc(t("ticket.offenses"))}">${items}</ul>
      <p class="ticket-summary-total">${esc(total)}</p>
      <p>${esc(t(isRed ? "ticket.howRed" : "ticket.howBlue"))}</p>
      <p class="ticket-summary-note">${esc(t("ticket.formNote"))}</p>
    </aside>
  `;
}

/**
 * 違反切符（青切符・赤切符）の DOM エレメントを生成する。英語・中国語では訳した要約を様式の上に添える。
 */
export function renderTicket(data: TicketData): HTMLElement {
  const wrapper = document.createElement("div");
  wrapper.innerHTML = renderTicketHtml(data);
  const form = (wrapper.firstElementChild as HTMLElement | null) ?? wrapper;
  const summary = renderTicketSummaryHtml(data.violations);
  if (!summary) return form;
  const both = document.createElement("div");
  both.className = "ticket-with-summary";
  both.innerHTML = summary;
  both.append(form);
  return both;
}
