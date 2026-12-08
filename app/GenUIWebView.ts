import { nativeComponent } from "nsh";

export const GenUIWebView = nativeComponent<
  { html: string },
  { message: { data: string }; load: Record<string, never>; error: { message: string } }
>("tidepool.genui", { props: ["html"], events: ["message", "load", "error"] });
