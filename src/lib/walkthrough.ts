export const chapters = [
  { title: "Connect an agent", start: 0 },
  { title: "Pair the recorder", start: 14.72 },
  { title: "Configure Codex", start: 33.53 },
  { title: "Inspect the failure", start: 55.65 },
];

export const durationLabel = "1:21";

export const transcript = [
  "Open the failure inbox and click Connect an agent. I’ll use Codex to show how a failed tool call gets here.",
  "Choose Codex from the agent menu. Leave Automatic capture selected, then download the recorder.",
  "With Node.js twenty-two or newer installed, open a terminal in your Downloads folder. Copy the pairing command from Toolstorm and run it there.",
  "When the recorder asks for a private MCP URL, copy it from Toolstorm, paste it at the prompt, and press Enter.",
  "Open your Codex configuration file. Find the entry for the local server you want to monitor. This one runs a document search.",
  "Set the command to node. Start the argument list with the recorder’s full path, then two dashes. After that, keep the original command and all its arguments. Save the file and restart Codex.",
  "Let’s try a document search. For this demo, the search tool returns a rate-limit error.",
  "Back in Toolstorm, the failure appears automatically. The row shows the tool, the agent that called it, the error category, and when it arrived.",
  "Select Replay to see how the same error affects a fictional support ticket. You can return to the inbox while your recorder keeps listening.",
];
