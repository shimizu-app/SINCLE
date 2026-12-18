import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { verifiedUser } from "@/lib/supabase/verified";
import type { Avatar, MemberStatus, Workspace, WorkspaceMember } from "@/types/db";

/** いま開いているワークスペースを覚えておく Cookie */
export const ACTIVE_WS_COOKIE = "syncle_ws";

export type Current = {
  userId: string;
  email: string;
  workspace: Workspace;
  member: WorkspaceMember;
};

/**
 * ログイン中のユーザーと、いま開いているワークスペースを返す。
 * どちらか欠けていれば認証の入口に飛ばす。
 * 画面（Server Component）の先頭で呼ぶ。
 *
 * 速さのために
 *   ・本人の確認は手元で（lib/supabase/verified.ts）。Supabase への往復なし
 *   ・ワークスペースと自分のメンバー行は、1回の問い合わせでまとめて取る
 *   ・枠（layout）と画面（page）の両方から呼ばれても、1回の表示につき1度だけ（cache）
 * 前は1回呼ぶたびに3往復を順番にしていて、それが枠と画面で2回走っていた。
 */
export const requireCurrent = cache(async (): Promise<Current> => {
  const supabase = await createClient();

  const { user } = await verifiedUser(supabase);
  if (!user) redirect("/auth");

  const store = await cookies();
  const activeId = store.get(ACTIVE_WS_COOKIE)?.value;
  if (!activeId) redirect("/auth/workspace");

  // RLS で自分の所属分しか返らないので、Cookie の値が他人のものでも取れない
  const { data: row } = await supabase
    .from("workspace_members")
    .select("*, workspace:workspaces(*)")
    .eq("workspace_id", activeId)
    .eq("user_id", user.id)
    .maybeSingle();

  const workspace = (row?.workspace ?? null) as Workspace | null;
  if (!row || !workspace) redirect("/auth/workspace");

  const { workspace: _joined, ...member } = row;
  void _joined;

  return {
    userId: user.id,
    email: user.email,
    workspace,
    member: {
      ...member,
      status: member.status as MemberStatus,
      avatar: member.avatar as unknown as Avatar,
      cover: (member.cover as unknown as Avatar) ?? null,
    },
  };
});
