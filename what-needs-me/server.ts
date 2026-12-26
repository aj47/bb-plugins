// bb-plugin-what-needs-me — backend entry.
//
// Holds the prompt and today's limits as settings, so every window and phone
// signed in to this bb shares them. app.tsx draws the button.
import { defineRpcContract } from "@get-bb/plugin-sdk";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { DEFAULT_PROMPT } from "./prompt";

const MAX_TODAY = 500;

export const rpcContract = defineRpcContract({
  saveToday: {
    input: z.object({ today: z.string().max(MAX_TODAY) }).strict(),
    output: z.object({ today: z.string() }).strict(),
  },
});

export default function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    today: {
      type: "string",
      label: "Today's limits",
      description: "Also editable next to the button. Time you have, and what you can't do right now.",
      experimental_schema: z.string().max(MAX_TODAY),
      default: "",
    },
    prompt: {
      type: "string",
      label: "Prompt",
      description: "{today} is replaced with today's limits. Its line is left out when there are none.",
      experimental_multiline: true,
      default: DEFAULT_PROMPT,
    },
  });

  bb.rpc.register(rpcContract, {
    async saveToday({ today }) {
      const next = await settings.experimental_set({ today: today.trim() });
      return { today: next.today };
    },
  });
}
