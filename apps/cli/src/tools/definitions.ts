import type { ToolDefinition } from "../provider/types.js";

const strictObject = {
  type: "object",
  additionalProperties: false,
} as const;

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read a UTF-8 text file from the current project.",
      strict: true,
      parameters: {
        ...strictObject,
        properties: {
          path: { type: "string", description: "Path relative to the current project." },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_files",
      description: "List files in a directory in the current project.",
      strict: true,
      parameters: {
        ...strictObject,
        properties: {
          path: { type: "string", description: "Directory relative to the current project." },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "grep_files",
      description: "Search for a regex pattern in project files.",
      strict: true,
      parameters: {
        ...strictObject,
        properties: {
          pattern: { type: "string", description: "Regular expression to search for." },
          path: { type: "string", description: "Directory or file to search under." },
          glob: { type: "string", description: "Optional filename filter, e.g. *.ts" },
        },
        required: ["pattern", "path", "glob"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "edit_file",
      description: "Replace an exact old_string with new_string in a text file.",
      strict: true,
      parameters: {
        ...strictObject,
        properties: {
          path: { type: "string", description: "Path relative to the current project." },
          old_string: { type: "string", description: "Exact text to find (must be unique)." },
          new_string: { type: "string", description: "Replacement text." },
        },
        required: ["path", "old_string", "new_string"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description: "Create or replace a UTF-8 text file in the current project.",
      strict: true,
      parameters: {
        ...strictObject,
        properties: {
          path: { type: "string", description: "Path relative to the current project." },
          content: { type: "string", description: "Complete file contents to write." },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_command",
      description: "Run a shell command in the project directory. Requires user approval.",
      strict: true,
      parameters: {
        ...strictObject,
        properties: {
          command: { type: "string", description: "Shell command to run." },
          cwd: { type: "string", description: "Working directory relative to project, or empty for project root." },
        },
        required: ["command", "cwd"],
      },
    },
  },
];
