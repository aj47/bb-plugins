// bb-plugin-what-needs-me — backend entry.
//
// Holds the prompt as a setting, so every window and phone signed in to this bb
// shares it. app.tsx draws the button.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { DEFAULT_PROMPT } from "./prompt";

export default function plugin(bb: BbPluginApi) {
  bb.settings.define({
    prompt: {
      type: "string",
      label: "Prompt",
      description: "{note} is replaced with what you type beside the button. Its line is left out when that's empty.",
      experimental_multiline: true,
      default: DEFAULT_PROMPT,
    },
  });
}
