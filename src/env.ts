import { env, UIKind } from "vscode";

// True when GistPad is running inside a web-based VS Code (e.g. vscode.dev or
// github.dev), where the extension executes in a Web Worker and has no access
// to Node's `fs`, `child_process`, or the `git` binary. Binary-file features
// (image paste, file uploads) depend on those and are therefore unsupported on
// web, so the UI for them is hidden and their code paths short-circuit.
export const isWeb = env.uiKind === UIKind.Web;
