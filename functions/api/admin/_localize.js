/* 한국 독자 기준 현지화.
   해외 웹진의 통화 기준(10파운드 이하, $20 이하 등)을 그대로 옮기면
   한국 독자에게는 판단 기준이 되지 않는다. 후보 제목·요약·분석 각도와
   초안 제목·본문의 해외 통화 금액을 원화 기준으로 바꿔 쓴다.
   환율은 대략값이며, 금액은 한국 독자가 체감하는 구간(5천 원 단위
   올림)으로 표기한다. 실제 한국 스토어 가격이 재료에 있으면 그 값을
   쓰는 것이 원칙이고, 이 변환은 해외 기준만 있을 때의 폴백이다. */

const RATES = { "파운드": 1850, "달러": 1450, "유로": 1600, "엔": 9.5, "위안": 200 };
const SYMBOLS = { "£": "파운드", "$": "달러", "€": "유로", "¥": "엔" };

/* 원화 구간 표기: 18,500원 -> "2만 원", 14,500원 -> "1만 5천 원".
   이하·미만 기준은 구간 상한으로 올림해 한국 기준 문턱으로 쓴다. */
export function krwBand(krw) {
  const band = Math.max(5000, Math.ceil(krw / 5000) * 5000);
  const man = Math.floor(band / 10000);
  const rest = band % 10000;
  if (!man) return (rest / 1000) + "천 원";
  return man + "만" + (rest ? " " + (rest / 1000) + "천" : "") + " 원";
}

function toKrw(amount, unit) {
  const rate = RATES[unit];
  if (!rate || !Number.isFinite(amount) || amount <= 0) return null;
  return krwBand(amount * rate);
}

const AMOUNT = "(\\d[\\d,]*(?:\\.\\d+)?)";
/* "10파운드 이하", "20달러 미만", "£10", "$19.99" 같은 해외 통화 금액.
   뒤에 이하·미만·이내가 붙은 문턱 표현과 일반 금액을 모두 원화로 바꾼다.
   단, "달러 환율"처럼 금액이 아닌 표현은 건드리지 않는다. */
/* thresholdsOnly: 본문처럼 정확한 해외 가격이 데이터인 곳에서는
   이하·미만 문턱 표현만 바꾸고 표의 가격 수치는 건드리지 않는다. */
export function localizeForeignCurrency(text, { thresholdsOnly = false } = {}) {
  let out = String(text || "");
  /* "under £10" 같은 영어 문턱이 번역 없이 남은 경우를 먼저 처리한다. */
  out = out.replace(new RegExp("\\bunder\\s+([£$€¥])\\s*" + AMOUNT, "gi"),
    (m, symbol, num) => {
      const krw = toKrw(parseFloat(num.replace(/,/g, "")), SYMBOLS[symbol]);
      return krw ? krw + " 이하" : m;
    });
  out = out.replace(new RegExp(AMOUNT + "\\s*(파운드|달러|유로|엔|위안)(\\s*(?:이하|미만|이내|대))?", "g"),
    (m, num, unit, suffix) => {
      if (thresholdsOnly && !suffix) return m;
      const krw = toKrw(parseFloat(num.replace(/,/g, "")), unit);
      if (!krw) return m;
      return krw + (suffix ? suffix.trim() === "대" ? "대" : " " + suffix.trim() : "");
    });
  out = out.replace(new RegExp("([£$€¥])\\s*" + AMOUNT + "(\\s*(?:이하|미만|이내))?", "g"),
    (m, symbol, num, suffix) => {
      if (thresholdsOnly && !suffix) return m;
      const krw = toKrw(parseFloat(num.replace(/,/g, "")), SYMBOLS[symbol]);
      if (!krw) return m;
      return krw + (suffix ? " " + suffix.trim() : "");
    });
  return out;
}

export function hasForeignCurrency(text) {
  return new RegExp(AMOUNT + "\\s*(파운드|달러|유로|엔|위안)|[£$€¥]\\s*" + AMOUNT).test(String(text || ""));
}
