import { Suspense } from "react";
import { requireCurrent } from "@/lib/workspace";
import { createClient } from "@/lib/supabase/server";
import { BottomNav } from "@/components/BottomNav";
import { LockGate } from "@/components/LockGate";
import { NavProgress } from "@/components/NavProgress";

const sum = (rows: unknown) =>
  ((rows ?? []) as { unread: number | string | null }[]).reduce((n, r) => n + Number(r.unread ?? 0), 0);

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const current = await requireCurrent();

  return (
    <div className="min-h-dvh pb-28">
      <Suspense fallback={null}>
        <NavProgress />
      </Suspense>
      <LockGate userId={current.member.user_id ?? current.member.id} email={current.email} name={current.member.name} />
      <div className="anim-screen">{children}</div>
      {/* バッジの数は後から届ける。数を数え終わるまで画面を待たせない */}
      <Suspense fallback={<BottomNav />}>
        <NavWithBadges workspaceId={current.workspace.id} />
      </Suspense>
    </div>
  );
}

/** 下のナビ。未読と未決の数を数えて出す（数えている間は、数なしのナビを先に出す） */
async function NavWithBadges({ workspaceId }: { workspaceId: string }) {
  const supabase = await createClient();

  const [{ count: openAgenda }, channels, dms] = await Promise.all([
    // 計画タブのバッジ＝未決の議題数
    supabase
      .from("agenda_items")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .neq("state", "decided"),
    // チャンネルタブのバッジ＝未読の合計（お客さま・議題・DM）
    supabase.rpc("list_channels", { p_workspace_id: workspaceId }),
    supabase.rpc("list_dm_threads", { p_workspace_id: workspaceId }),
  ]);

  return <BottomNav badges={{ roadmap: openAgenda ?? 0, channels: sum(channels.data) + sum(dms.data) }} />;
}
