import { cleanup, colorScheme, Scroll, signal, Text, View, type ViewStyle } from "nsh";
import { Button, Dialog, Input, Select } from "nsh/base";
import { Personal } from "personal/native";
import { Avatar } from "./Avatar";
import type { Mascot } from "./sea-mascots";

type Settings = Awaited<ReturnType<typeof Personal.snapshot>>["settings"];
type Models = Awaited<ReturnType<typeof Personal.engineModels>>;
type Model = Models[number];
type Catalog = { kind: "loading" } | { kind: "ready"; models: Models } | { kind: "error"; message: string };

export const kernelLabels: Record<string, string> = {
  pi: "Pi", claude: "Claude Code", codex: "Codex", devin: "Devin", cursor: "Cursor", opencode: "OpenCode",
  gemini: "Gemini CLI", copilot: "GitHub Copilot", kimi: "Kimi CLI", qwen: "Qwen Code",
  dsh: "DeepSeek Harness", grok: "Grok", goose: "Goose", antigravity: "Antigravity",
  kiro: "Kiro", amp: "Amp", qoder: "Qoder", custom: "自定义 ACP",
};
function engineName(kernel: string, custom: string) {
  return kernel === "custom" && custom.trim() ? custom.trim() : kernelLabels[kernel] ?? kernel;
}
function modelId(s: Settings) {
  if (s.kernel === "pi") return s.model;
  if (s.kernel === "codex") return s.codexModel;
  return s.kernel === "claude" ? "" : s.acpModel;
}
export function engineSummary(s: Settings) {
  return `${engineName(s.kernel, s.acpName)} · ${modelId(s) || "默认模型"}`;
}

const dark = () => colorScheme() === "dark";
const color = {
  get card() { return dark() ? "#242428" : "#fffefa"; },
  get ink() { return dark() ? "#eeeeee" : "#232b32"; },
  get muted() { return dark() ? "#b0b0b5" : "#616c73"; },
  get line() { return dark() ? "#444449" : "#e4e5e3"; },
  get field() { return dark() ? "#303034" : "#f5f5f2"; },
  get selected() { return dark() ? "#293653" : "#eaf0ff"; },
  get link() { return dark() ? "#a6bfff" : "#345fce"; },
  get green() { return dark() ? "#a9d8bb" : "#527e69"; },
  get error() { return dark() ? "#f7b5a8" : "#9a4036"; },
};
const row: ViewStyle = { flexDirection: "row", alignItems: "center", gap: 10 };

function Command(p: { id: string; label: string; title?: string; disabled?: boolean; primary?: boolean; link?: boolean; press: () => void }) {
  return <Button testID={p.id} accessibilityLabel={p.label} disabled={p.disabled} onPress={p.press}
    hoverStyle={{ backgroundColor: p.primary ? "#2b51b4" : color.selected }} focusVisibleStyle={{ borderWidth: 2, borderColor: color.link }}
    style={{ alignItems: "center", justifyContent: "center", minHeight: 34, paddingHorizontal: p.link ? 4 : 13,
      borderRadius: 8, backgroundColor: p.primary ? "#345fce" : p.link ? "transparent" : color.field, opacity: p.disabled ? 0.5 : 1 }}>
    <Text style={{ fontSize: 13, fontWeight: "500", color: p.primary ? "#ffffff" : p.link ? color.link : color.ink }}>{p.title ?? p.label}</Text>
  </Button>;
}
function Field(p: { label: string; value: string; change: (v: string) => void }) {
  return <View style={{ gap: 4 }}><Text style={{ fontSize: 12, color: color.muted }}>{p.label}</Text>
    <Input accessibilityLabel={p.label} value={p.value} onChange={e => p.change(e.value)}
      style={{ height: 35, paddingHorizontal: 10, fontSize: 14, color: color.ink, backgroundColor: color.field, borderRadius: 8 }} />
  </View>;
}
function Choice(p: { id: string; label: string; items: { value: string; title: string; disabled?: boolean }[]; value: string; change: (v: string) => void; disabled: boolean }) {
  const title = () => p.items.find(item => item.value === p.value)?.title ?? p.items[0]?.title;
  return <View style={{ gap: 6 }}><Text style={{ fontSize: 13, color: color.muted }}>{p.label}</Text>
    <Select testID={p.id} accessibilityLabel={p.label} items={p.items} value={p.value} disabled={p.disabled} searchable={p.items.length > 12} searchPlaceholder="搜索模型"
      onChange={e => { if (e.value !== null) p.change(e.value); }}
      popupStyle={{ padding: 4, backgroundColor: color.card, borderColor: color.line, borderWidth: 1, borderRadius: 9 }}
      itemStyle={{ paddingHorizontal: 10, paddingVertical: 7, color: color.ink, fontSize: 14 }}
      trigger={<View style={{ ...row, paddingHorizontal: 12, height: 38, borderWidth: 1, borderColor: color.line, borderRadius: 8, backgroundColor: color.field }}>
        <Text style={{ flex: 1, numberOfLines: 1, fontSize: 14, color: color.ink }}>{title()}</Text>
        <If when={p.items.length > 1}><Text style={{ color: color.muted }}>⌄</Text></If>
      </View>} />
  </View>;
}

export function AgentEngineEditor(p: { agentId: string; value: Settings; mascot: Mascot; viewport: { width: number; height: number }; close: () => void }) {
  const id = p.agentId, original = p.value;
  const draft = signal<Settings>({ ...original }), rawArgs = signal(JSON.stringify(original.acpArgs));
  const management = signal(false), manageKernel = signal(original.kernel);
  const detected = signal<string[]>([]), scanning = signal(false), scanError = signal("");
  const catalog = signal<Catalog>({ kind: "loading" }), saving = signal(false), error = signal("");
  let active = true, generation = 0;
  cleanup(() => { active = false; });
  const width = () => Math.min(712, p.viewport.width - 32);
  const height = () => Math.min(management() ? 480 : 402, p.viewport.height - 32);
  const leftWidth = () => Math.max(110, Math.min(250, (width() - 50) * 0.38));
  const name = (kernel: string) => engineName(kernel, draft().acpName);
  const models = (): Models => { const c = catalog(); return c.kind === "ready" ? c.models : []; };
  const modelKey = (m: Model) => JSON.stringify([m.provider, m.id]);
  const currentModel = () => models().find(m => m.id === modelId(draft()) && (draft().kernel !== "pi" || m.provider === draft().provider));
  const modelUnavailable = () => catalog().kind === "ready" && Boolean(modelId(draft())) && !currentModel();
  const currentKey = () => { const m = currentModel(); return m ? modelKey(m) : modelId(draft()) || "default"; };
  const modelChoices = () => {
    const choices: { value: string; title: string; disabled?: boolean }[] = [{ value: "default", title: "使用引擎默认模型" }, ...models().map(m => ({ value: modelKey(m), title: draft().kernel === "pi" ? `${m.provider} / ${m.label}` : m.label }))];
    if (modelId(draft()) && !currentModel()) choices.push({ value: currentKey(), title: modelUnavailable() ? `${modelId(draft())}（不可用）` : modelId(draft()), disabled: true });
    return choices;
  };
  const choices = () => [...new Set([original.kernel, ...detected(), draft().kernel])];
  const effortChoices = () => [{ value: "default", title: "使用引擎默认强度" }, ...(currentModel()?.efforts ?? []).map(v => ({ value: v, title: v }))];
  function patch(values: Partial<Settings>) { draft.set({ ...draft(), ...values }); error.set(""); }
  function parseArgs() {
    const args: unknown = JSON.parse(rawArgs() || "[]");
    if (!Array.isArray(args) || !args.every((v: unknown) => typeof v === "string")) throw new Error("启动参数需要填写 JSON 字符串数组");
    return args;
  }
  function candidate() {
    const settings = draft();
    if (settings.kernel !== "custom") return settings;
    return { ...settings, acpArgs: parseArgs(), acpName: settings.acpName.trim(), acpCommand: settings.acpCommand.trim() };
  }
  async function discover() {
    if (scanning()) return;
    scanning.set(true); scanError.set("");
    try { const result = await Personal.discoverAgents(id); if (active) detected.set(result); }
    catch (e) { if (active) scanError.set(String(e)); }
    finally { if (active) scanning.set(false); }
  }
  async function probe() {
    const attempt = ++generation;
    catalog.set({ kind: "loading" });
    try {
      const available = await Personal.engineModels(id, candidate());
      if (active && generation === attempt) {
        catalog.set({ kind: "ready", models: available });
        if (draft().thinkingEffort && !currentModel()?.efforts.includes(draft().thinkingEffort)) patch({ thinkingEffort: "" });
      }
    } catch (e) { if (active && generation === attempt) catalog.set({ kind: "error", message: String(e) }); }
  }
  function chooseKernel(k: string) {
    if (saving()) return;
    if (draft().kernel !== k) {
      patch({ kernel: k, acpModel: k === original.kernel ? original.acpModel : "",
        thinkingEffort: k === original.kernel ? original.thinkingEffort : "" });
    }
    void probe();
  }
  function chooseModel(key: string) {
    const m = models().find(option => modelKey(option) === key);
    if (!m && key !== "default") return;
    const value = m?.id ?? "";
    const kernel = draft().kernel;
    if (kernel === "pi") patch({ model: value, provider: m?.provider ?? "", thinkingEffort: "" });
    else if (kernel === "codex") patch({ codexModel: value, thinkingEffort: "" });
    else patch({ acpModel: value, thinkingEffort: "" });
    if (kernel === "pi") void probe();
  }
  function manage() { manageKernel.set(draft().kernel); management.set(true); error.set(""); }
  function leaveManagement(use: string) {
    if (use === "custom") {
      try {
        patch({ acpArgs: parseArgs() });
      } catch (e) { error.set(String(e)); return; }
    }
    management.set(false); error.set(""); chooseKernel(use);
  }
  async function apply() {
    if (saving() || modelUnavailable()) return;
    saving.set(true); error.set("");
    try {
      await Personal.switchEngine(id, candidate());
      if (active) p.close();
    } catch (e) { if (active) error.set(String(e)); }
    finally { if (active) saving.set(false); }
  }
  function dismiss() { if (!saving()) p.close(); }
  void discover();
  void probe();

  function engineRow(k: () => string, manager: boolean) {
    const selected = () => (manager ? manageKernel() : draft().kernel) === k();
    const detail = () => manager ? detected().includes(k()) ? "已检测" : "" : k() === original.kernel ? "当前" : selected() ? "已选" : "";
    return <Button testID={`${manager ? "manage-choice" : "engine-choice"}-${k()}`} accessibilityLabel={name(k())} selected={selected()}
      disabled={saving()} onPress={() => { if (manager) { manageKernel.set(k()); error.set(""); } else chooseKernel(k()); }}
      hoverStyle={{ backgroundColor: color.field }} focusVisibleStyle={{ borderColor: color.link, borderWidth: 2 }}
      style={{ ...row, height: 38, paddingHorizontal: 12, borderRadius: 8, backgroundColor: selected() ? color.selected : color.card }}>
      <Text style={{ flex: 1, fontSize: 15, numberOfLines: 1, fontWeight: "500", color: selected() ? color.link : color.ink }}>{name(k())}</Text>
      <Text style={{ fontSize: 12, color: selected() ? color.link : color.muted }}>{detail()}</Text>
    </Button>;
  }
  function statusText() {
    const state = catalog();
    if (state.kind === "loading") return "正在验证…";
    if (state.kind === "error") return "连接失败";
    if (modelUnavailable()) return "模型不可用";
    // Pi can list a second profile even when its CLI default cannot connect.
    if (draft().kernel === "pi" && !draft().model && state.models.length) return "已读取模型";
    return "连接可用";
  }
  const problem = () => { const c = catalog(); return c.kind === "error" ? c.message : ""; };
  const pad = () => width() < 500 ? 14 : 22;
  return <Dialog testID="engine-dialog" accessibilityLabel={`${original.name}的运行引擎`}
    closeOnEscape={!saving()} closeOnBackdropPress={!saving()} onOpenChange={e => { if (!e.open) dismiss(); }}
    backdropStyle={{ backgroundColor: "#181b213c" }} style={{ position: "absolute", left: (p.viewport.width - width()) / 2,
      top: (p.viewport.height - height()) / 2, width: width(), height: height(), padding: pad(), borderWidth: 1,
      borderRadius: 20, borderColor: color.line, backgroundColor: color.card, gap: 15 }}>
    <View style={{ ...row, gap: 14, paddingBottom: 14, borderBottomWidth: 1, borderColor: color.line }}>
      <View style={{ width: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: dark() ? color.field : "#f7ece6" }}>
        <Avatar name={original.name} size={38} mascot={p.mascot} state="idle" static />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}><Text style={{ fontSize: 21, fontWeight: "600", color: color.ink, numberOfLines: 1 }}>{management() ? "管理本机引擎" : `${original.name}的运行引擎`}</Text>
        <Text style={{ fontSize: 13, color: color.muted, numberOfLines: 1 }}>{`${management() ? original.name + " · " : ""}当前使用 ${engineSummary(original)}`}</Text>
      </View>
      <Command id="engine-close" label="关闭引擎编辑器" title="×" link disabled={saving()} press={dismiss} />
    </View>
    <If when={management()} else={<View style={{ flex: 1, flexDirection: "row", gap: pad() }}>
      <View style={{ width: leftWidth(), paddingRight: 12, borderRightWidth: 1, borderColor: color.line, gap: 7 }}>
        <Text style={{ paddingLeft: 5, fontSize: 13, color: color.muted }}>本机引擎</Text>
        <Scroll style={{ flex: 1 }} contentStyle={{ gap: 4 }}><Each of={choices()}>{k => engineRow(k, false)}</Each></Scroll>
        <View style={{ alignItems: "flex-start" }}><Command id="engine-manage" label="管理本机引擎" title="管理本机引擎 ↗" link disabled={saving()} press={manage} /></View>
      </View>
      <Scroll style={{ flex: 1, minWidth: 0 }} contentStyle={{ gap: 12, paddingBottom: 4 }}>
        <View style={{ ...row, flexWrap: "wrap", gap: 8 }}><Text style={{ fontSize: 19, fontWeight: "600", color: color.ink }}>{name(draft().kernel)}</Text>
          <Text style={{ fontSize: 12, color: modelUnavailable() || catalog().kind === "error" ? color.error : catalog().kind === "ready" ? color.green : color.muted }}>{`● ${statusText()}`}</Text>
        </View>
        <Choice id="engine-model" label="模型" items={modelChoices()} value={currentKey()} change={chooseModel} disabled={saving() || modelChoices().length === 1} />
        <If when={(currentModel()?.efforts.length ?? 0) > 0}><Choice id="engine-effort" label="思考强度" items={effortChoices()} value={draft().thinkingEffort || "default"} disabled={saving()} change={v => patch({ thinkingEffort: v === "default" ? "" : v })} /></If>
        <If when={catalog().kind === "ready" && !modelId(draft())}><Text style={{ fontSize: 13, color: color.muted }}>此引擎使用本机 CLI 的模型配置。</Text></If>
        <If when={modelUnavailable()}><Text style={{ fontSize: 13, color: color.error }}>所选模型已不可用。请选择其他模型或使用引擎默认模型。</Text></If>
        <If when={problem()}><View style={{ alignItems: "flex-start", gap: 6 }}><Text style={{ fontSize: 13, color: color.error }}>{problem()}</Text><Command id="engine-retry" label="重新验证" link disabled={saving()} press={() => { void probe(); }} /></View></If>
        <If when={error()}><Text style={{ fontSize: 13, color: color.error }}>{error()}</Text></If>
      </Scroll>
    </View>}>
      <View style={{ flex: 1, flexDirection: "row", gap: pad() }}>
        <Scroll testID="engine-supported" style={{ width: leftWidth(), borderRightWidth: 1, borderColor: color.line }} contentStyle={{ paddingRight: 12, gap: 4 }}>
          <Each of={[...new Set([...choices(), ...Object.keys(kernelLabels)])]}>{k => engineRow(k, true)}</Each>
        </Scroll>
        <Scroll style={{ flex: 1, minWidth: 0 }} contentStyle={{ gap: 9 }}>
          <Text style={{ fontSize: 19, fontWeight: "600", color: color.ink }}>{name(manageKernel())}</Text>
          <Text style={{ fontSize: 13, color: color.muted }}>{detected().includes(manageKernel()) ? "此 Mac 已检测到程序。" : "可手动选择此引擎，返回后验证连接。"}</Text>
          <If when={["pi", "codex", "custom"].includes(manageKernel())}><Text style={{ fontSize: 12, color: color.muted }}>{`以下配置在为${original.name}保存引擎后生效。`}</Text></If>
          <If when={manageKernel() === "pi"}><Field label="Pi 程序路径" value={draft().piPath} change={v => patch({ piPath: v })} /></If>
          <If when={manageKernel() === "codex"}><Field label="Codex 程序路径" value={draft().codexPath} change={v => patch({ codexPath: v })} /></If>
          <If when={manageKernel() === "custom"}><View style={{ gap: 6 }}>
            <Field label="ACP 名称" value={draft().acpName} change={v => patch({ acpName: v })} />
            <Field label="可执行文件" value={draft().acpCommand} change={v => patch({ acpCommand: v })} />
            <Field label="启动参数（JSON 数组）" value={rawArgs()} change={v => { rawArgs.set(v); error.set(""); }} />
          </View></If>
          <View style={{ alignItems: "flex-start" }}><Command id="engine-rescan" label={scanning() ? "正在检测…" : "重新检测"} link disabled={scanning()} press={() => { void discover(); }} /></View>
          <If when={scanError() || error()}><Text style={{ color: color.error, fontSize: 13 }}>{error() || scanError()}</Text></If>
        </Scroll>
      </View>
    </If>
    <View style={{ ...row, flexWrap: "wrap", justifyContent: "flex-end", borderTopWidth: 1, borderColor: color.line, paddingTop: 12 }}>
      <If when={management()} else={<>
        <Text style={{ flex: 1, minWidth: 80, fontSize: 13, color: color.muted }}>{`新启动的任务使用 ${name(draft().kernel)}。`}</Text>
        <Command id="engine-cancel" label="取消" disabled={saving()} press={dismiss} />
        <Command id="engine-apply" label={saving() ? "正在验证…" : draft().kernel === original.kernel ? "验证并保存" : `切换到 ${name(draft().kernel)}`} primary disabled={saving() || modelUnavailable()} press={() => { void apply(); }} />
      </>}>
        <Command id="engine-return" label={`返回${original.name}`} press={() => leaveManagement(draft().kernel)} />
        <Command id="engine-use" label={`选择 ${name(manageKernel())}`} primary press={() => leaveManagement(manageKernel())} />
      </If>
    </View>
  </Dialog>;
}

