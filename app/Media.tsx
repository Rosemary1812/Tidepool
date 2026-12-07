import { AudioPlayer, cleanup, effect, colorScheme, Image, signal, Text, Video, View } from "nsh";
import { Button, Dialog } from "nsh/base";
import { Personal } from "personal/native";

type Presentation = Awaited<ReturnType<typeof Personal.snapshot>>["messages"][number]["content"][number];
export type MediaFile = { id: string; name: string; path: string; kind: "image" | "video" | "audio" | "file"; size: number };
const ink = () => colorScheme() === "dark" ? "#eeeeee" : "#262529";
const paper = () => colorScheme() === "dark" ? "#242428" : "#ffffff";
function isFile(value: unknown): value is MediaFile {
  return typeof value === "object" && value !== null && "id" in value && typeof value.id === "string" &&
    "name" in value && typeof value.name === "string" && "path" in value && typeof value.path === "string" && value.path.startsWith("/") &&
    "kind" in value && (value.kind === "image" || value.kind === "video" || value.kind === "audio" || value.kind === "file") &&
    "size" in value && typeof value.size === "number" && Number.isFinite(value.size) && value.size >= 0;
}
export function parseFiles(data: string): MediaFile[] {
  const value: unknown = JSON.parse(data);
  if (typeof value !== "object" || value === null || !("files" in value) || !Array.isArray(value.files) || !value.files.every(isFile)) throw new Error("展示记录损坏");
  return value.files;
}
function Control(p: { label: string; press: () => void }) {
  return <Button accessibilityLabel={p.label} onPress={p.press} style={{ padding: 8, borderRadius: 8 }}><Text style={{ color: ink(), fontSize: 12 }}>{p.label}</Text></Button>;
}
function Audio(p: { file: MediaFile }) {
  const playing = signal(false), error = signal(""), time = signal(0);
  let player: AudioPlayer | undefined;
  cleanup(() => player?.dispose());
  function toggle() {
    try {
      if (!player) {
        player = new AudioPlayer(p.file.path);
        player.on("progress", e => time.set(e.currentTime));
        player.on("end", () => playing.set(false));
        player.on("error", () => { error.set("音频无法播放，请尝试打开文件"); playing.set(false); });
      }
      if (playing()) player.pause(); else player.play();
      playing.set(!playing());
    } catch (e) { error.set(String(e)); }
  }
  return <View><Control label={playing() ? "暂停音频" : "播放音频"} press={toggle} /><Text style={{ color: ink(), fontSize: 12 }}>{Math.floor(time())} 秒</Text><If when={error()}><Text style={{ color: "#b45147" }}>{error()}</Text></If></View>;
}
function FileCard(p: { file: MediaFile; zoom: () => void }) {
  const error = signal("");
  const paused = signal(true);
  async function open(reveal: boolean) {
    try { await Personal.openMedia(p.file.path, reveal); } catch (e) { error.set(String(e)); }
  }
  return <View testID={`media-${p.file.id}`} style={{ width: 280, maxWidth: "100%", padding: 10, gap: 6, borderRadius: 12, backgroundColor: paper() }}>
    <If when={p.file.kind === "image"}><Button accessibilityLabel={`预览 ${p.file.name}`} onPress={p.zoom}><Image src={p.file.path} onError={() => error.set("图片无法读取，请尝试打开文件")} style={{ width: 260, height: 150, objectFit: "contain" }} /></Button></If>
    <If when={p.file.kind === "video"}><Video src={p.file.path} controls paused={paused()} onError={() => error.set("视频无法播放，请尝试打开文件")} style={{ width: 260, height: 150, objectFit: "contain" }} /><Control label={paused() ? "播放视频" : "暂停视频"} press={() => paused.set(!paused())} /></If>
    <If when={p.file.kind === "audio"}><Audio file={p.file} /></If>
    <Text style={{ color: ink(), fontSize: 13, numberOfLines: 2 }}>{p.file.name}</Text>
    <Text style={{ color: ink(), fontSize: 11 }}>{Math.ceil(p.file.size / 1024)} KB</Text>
    <View style={{ flexDirection: "row" }}><Control label="打开文件" press={() => { void open(false); }} /><Control label="在访达中显示" press={() => { void open(true); }} /></View>
    <If when={error()}><Text style={{ color: "#b45147", fontSize: 12 }}>{error()}</Text></If>
  </View>;
}
export function Files(p: { files: MediaFile[] }) {
  const selected = signal<MediaFile | null>(null), scale = signal(1);
  const images = () => p.files.filter(f => f.kind === "image");
  function step(delta: number) {
    const all = images(), index = all.findIndex(f => f.id === selected()?.id);
    selected.set(all[(index + delta + all.length) % all.length] ?? null); scale.set(1);
  }
  return <View style={{ gap: 8, maxWidth: "100%" }}><Each of={p.files}>{file => <FileCard file={file()} zoom={() => { selected.set(file()); scale.set(1); }} />}</Each>
    <If when={selected()}>{file => <Dialog accessibilityLabel="图片图库" onOpenChange={e => { if (!e.open) selected.set(null); }} backdropStyle={{ backgroundColor: "#000000bb" }} style={{ width: 780, maxWidth: "95%", height: 600, maxHeight: "90%", padding: 16, gap: 12, backgroundColor: paper(), borderRadius: 18 }}>
      <Text style={{ color: ink() }}>{file().name}</Text>
      <View style={{ flex: 1, overflow: "hidden", alignItems: "center", justifyContent: "center" }}><Image src={file().path} style={{ width: "100%", height: "100%", objectFit: "contain", transform: [{ scale: scale() }] }} /></View>
      <View style={{ flexDirection: "row" }}><Control label="上一张" press={() => step(-1)} /><Control label="下一张" press={() => step(1)} /><Control label="放大" press={() => scale.set(Math.min(4, scale() + 0.5))} /><Control label="缩小" press={() => scale.set(Math.max(1, scale() - 0.5))} /><Control label="关闭图库" press={() => selected.set(null)} /></View>
    </Dialog>}</If>
  </View>;
}
export function Media(p: { content: Presentation }) {
  if (p.content.kind !== "files") return <Text style={{ color: ink() }}>此版本暂不支持该展示内容</Text>;
  if (p.content.version !== 1) return <Text style={{ color: ink() }}>请更新客户端以查看此展示</Text>;
  try { return <Files files={parseFiles(p.content.data)} />; }
  catch { return <Text style={{ color: "#b45147" }}>展示记录损坏，文字历史仍可查看</Text>; }
}

export function AttachmentPreview(p: { text: string }) {
  const files = signal<MediaFile[]>([]), error = signal("");
  effect(() => {
    const text = p.text;
    let current = true;
    if (!text.includes("- `")) { files.set([]); return; }
    void Personal.attachmentPreview(text).then(data => { if (current) { files.set(parseFiles(data)); error.set(""); } }).catch(e => { if (current) error.set(String(e)); });
    cleanup(() => { current = false; });
  });
  return <View><If when={files().length}><Files files={files()} /></If><If when={error()}><Text style={{ color: "#b45147" }}>{error()}</Text></If></View>;
}
