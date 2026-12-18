import { C } from "@/lib/design";

/**
 * 別の画面へ移るとき、中身が届くまで先に出しておく枠。
 * これがあると、タブを押した瞬間に画面が切り替わる（中身は届きしだい入れ替わる）。
 */
export default function Loading() {
  const bar = (w: string, h = 14) => (
    <div className="skeleton" style={{ width: w, height: h, borderRadius: 8 }} />
  );
  return (
    <div aria-busy="true" aria-label="読み込んでいます">
      <header
        className="bg-white px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-3"
        style={{ borderBottom: `2px solid ${C.line}`, borderRadius: "0 0 14px 28px" }}
      >
        {bar("38%", 22)}
        <div className="mt-2">{bar("24%", 10)}</div>
      </header>
      <div className="px-4 py-4 space-y-3">
        <div className="skeleton" style={{ height: 44, borderRadius: "14px 7px 14px 7px" }} />
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="bg-white p-3.5 space-y-2.5"
            style={{
              border: `2px solid ${C.line}`,
              borderRadius: i % 2 ? "13px 26px 13px 26px" : "26px 13px 26px 13px",
            }}
          >
            {bar("55%", 16)}
            {bar("80%", 11)}
            {bar("35%", 11)}
          </div>
        ))}
      </div>
    </div>
  );
}
