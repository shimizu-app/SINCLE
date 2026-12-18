/**
 * ログイン中の人を「手元で」確かめる。
 *
 * これまでは画面を開くたび・ボタンを押すたびに getUser() で Supabase に問い合わせていた。
 * 1回の操作で、入口（middleware）・枠（layout）・画面（page）・操作（action）のそれぞれが
 * 同じ問い合わせをしていて、その往復の分だけ待たされていた。
 *
 * Supabase のトークンは署名つき（ES256）なので、公開鍵で署名を確かめれば
 * 問い合わせなくても本人だとわかる（getClaims）。公開鍵は10分おぼえておく。
 * Cookie の中身を書き換えられても、署名が合わないので通らない。
 *
 * 期限切れのトークンの取り直しは、これまでと同じく中で行われる。
 * 古い方式（HS256）のトークンのときは、getClaims が自分で getUser に切り替える。
 *
 * 確かめるのは「本人であること」だけ。何が見えるか・書けるかは、
 * これまで通りデータベース（RLS）が毎回決める。
 */

type AuthError = { message?: string; status?: number; code?: string; name?: string };

type ClaimsClient = {
  auth: {
    getClaims: () => Promise<{
      data: { claims: Record<string, unknown> } | null;
      error: AuthError | null;
    }>;
  };
};

export type VerifiedUser = { id: string; email: string };

export async function verifiedUser(
  supabase: ClaimsClient
): Promise<{ user: VerifiedUser | null; error: AuthError | null }> {
  let result: Awaited<ReturnType<ClaimsClient["auth"]["getClaims"]>>;
  try {
    result = await supabase.auth.getClaims();
  } catch (e) {
    // 公開鍵を取りに行けなかった等。呼び出し側が「繋がらない」と「未ログイン」を分ける
    return { user: null, error: e as AuthError };
  }

  const claims = result.data?.claims;
  const sub = claims?.sub;
  if (typeof sub !== "string" || !sub) return { user: null, error: result.error ?? null };

  return {
    user: { id: sub, email: typeof claims?.email === "string" ? claims.email : "" },
    error: null,
  };
}
