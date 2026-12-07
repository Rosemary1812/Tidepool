import { cleanup, effect, platform, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Personal } from "personal/native";
import { GenUIWebView } from "./GenUIWebView";
import { genuiPage, parsePageEvent, type Submission } from "./genui-page";

type Presentation = Awaited<ReturnType<typeof Personal.snapshot>>["messages"][number]["content"][number];
type Page = { title: string; html: string; state: unknown; revision: number; submitted: boolean };
function parsePage(raw: string): Page | null {
  try {
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== "object" || !("title" in v) || typeof v.title !== "string"
      || !("html" in v) || typeof v.html !== "string" || !("state" in v)
      || !("revision" in v) || typeof v.revision !== "number" || !Number.isInteger(v.revision)
      || !("submitted_id" in v) || !(v.submitted_id === null || typeof v.submitted_id === "string")) return null;
    return { title: v.title, html: v.html, state: v.state, revision: v.revision, submitted: v.submitted_id !== null };
  } catch { return null; }
}

export function GenUI(p: { content: () => Presentation }) {
  if (platform.os !== "macos") return <Text>此平台暂不支持隔离交互页面，请使用聊天摘要。</Text>;
  const open = signal(false);
  let displayedData = p.content().data;
  effect(() => {
    const next = p.content().data;
    if (next !== displayedData) { displayedData = next; open.set(false); }
  });
  const page = () => p.content().version === 1 ? parsePage(p.content().data) : null;
  return <View style={{ gap: 8, width: "100%" }}>
    <Button testID={`ui-open-${p.content().id}`} onPress={() => open.set(!open())} disabled={!page()}
      style={{ padding: 10, borderRadius: 10, backgroundColor: "#3566f018" }}>
      <Text style={{ color: "#3566f0", fontSize: 14 }}>{!page() ? "此版本的交互页面暂不支持" : open() ? "收起交互页面" : `打开交互页面 · ${page()?.title}`}</Text>
    </Button>
    <If when={open()}><PagePanel content={p.content()} /></If>
  </View>;
}

function PagePanel(p: { content: Presentation }) {
  const page = parsePage(p.content.data);
  if (!page) return <Text>页面记录无法读取</Text>;
  const revision = page.revision;
  const token = Personal.newId();
  let eventId = Personal.newId();
  const pending = signal<Submission | null>(null), error = signal(""), loaded = signal(false), sending = signal(false), sent = signal(page.submitted);
  const source = genuiPage(page.html, page.state, token);
  const timer = setTimeout(() => { if (!loaded()) error.set("页面加载超时，请收起后重试；聊天摘要仍可使用。"); }, 12000);
  cleanup(() => clearTimeout(timer));
  async function submit() {
    const value = pending();
    if (!value || sending() || sent()) return;
    sending.set(true); error.set("");
    try {
      await Personal.submitUi(p.content.agentId, p.content.id, revision, eventId, value.action, JSON.stringify(value.data));
      sent.set(true); pending.set(null);
    } catch (e) { error.set(String(e)); } finally { sending.set(false); }
  }
  return <View style={{ gap: 8, width: "100%" }}>
    <Text style={{ fontSize: 12, color: "#89838b" }}>页面调整在本地进行。点击页面中的提交，再确认发送给原 Agent。</Text>
    <If when={!loaded() && !error()}><Text style={{ color: "#89838b", fontSize: 12 }}>正在加载页面…</Text></If>
    <GenUIWebView testID={`ui-web-${p.content.id}`} html={source} style={{ height: 340, width: "100%", backgroundColor: "#ffffff" }}
      onLoad={() => loaded.set(true)} onError={e => error.set(`页面不可用：${e.message}`)}
      onMessage={e => { if (!sent() && !sending() && !pending()) { const event = parsePageEvent(e.data, token); if (event?.kind === "error") error.set(`页面脚本错误：${event.message}`); else if (event?.kind === "submission") { eventId = Personal.newId(); pending.set(event.value); error.set(""); } } }} />
    <If when={pending() && !sent()}><View style={{ gap: 6 }}>
      <Text style={{ fontSize: 12, color: "#89838b" }}>{`待发送操作：${pending()?.action}`}</Text>
      <Scroll style={{ maxHeight: 120 }}><View selectable><Text style={{ fontSize: 12, color: "#89838b" }}>{JSON.stringify(pending()?.data, null, 2)}</Text></View></Scroll>
      <Button testID={`ui-confirm-${p.content.id}`} disabled={sending()} onPress={() => { void submit(); }} style={{ padding: 10, borderRadius: 10, backgroundColor: "#3566f0" }}>
        <Text style={{ color: "#ffffff", fontSize: 14 }}>{sending() ? "正在发送…" : "确认发送给 Agent"}</Text>
      </Button>
      <Button disabled={sending()} onPress={() => pending.set(null)} style={{ padding: 8 }}><Text style={{ color: "#89838b", fontSize: 12 }}>取消此次提交，返回调整</Text></Button>
    </View></If>
    <If when={sent()}><Text style={{ fontSize: 12, color: "#89838b" }}>此版本已提交。Agent 更新页面后可再次提交。</Text></If>
    <If when={error()}><Text style={{ fontSize: 12, color: "#b45147" }}>{error()}</Text></If>
  </View>;
}
