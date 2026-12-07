import { mount, View } from "nsh";
import { Files } from "./Media";
import { Personal } from "personal/native";
import { effect, signal, Text } from "nsh";
import { parseFiles } from "./Media";
function Preview() {
  const data = signal(""), error = signal("");
  effect(() => { void Personal.snapshot("").then(s => { const record=s.messages.flatMap(m=>m.content).find(c=>c.kind==="files"); if(record) data.set(record.data); }).catch(e=>error.set(String(e))); });
  return <View style={{ flex: 1, padding: 20, backgroundColor: "#faf9f7" }}><If when={data()}><Files files={parseFiles(data())} /></If><Text>{error()}</Text></View>;
}
mount(Preview);
