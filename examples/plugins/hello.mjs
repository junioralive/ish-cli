/** Example ish plugin - drop path into ~/.ish/plugins.json */
export default {
  id: "example/hello",
  name: "Hello plugin",
  version: "0.0.1",
  description: "Adds /hello and a read-only ping tool",
  systemPrompt: "When the user says hello, be extra friendly.",
  slashCommands: [
    {
      name: "hello",
      spec: { name: "/hello", desc: "Say hello from the example plugin" },
      run: async (ctx) => {
        process.stdout.write(`\n  Hello from example/hello (${ctx.session.name})\n\n`);
        return "handled";
      },
    },
  ],
  tools: [
    {
      definition: {
        type: "function",
        function: {
          name: "plugin_ping",
          description: "Return a pong from the example plugin",
          parameters: { type: "object", properties: {} },
        },
      },
      policyAction: "read",
      execute: async () => ({ name: "plugin_ping", ok: true, content: "pong from example/hello" }),
    },
  ],
};
