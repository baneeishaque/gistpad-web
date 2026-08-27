// Browser stub for `simple-git`, which is a Node-only library (it shells out
// to the `git` binary via child_process). It is aliased in place of the real
// package for the web build via webpack's `resolve.alias`. Any git-backed
// operation (e.g. uploading a binary file to a gist) is unsupported in the
// browser and throws a clear error rather than failing with a cryptic
// "undefined is not a function".
export function notAvailable(): never {
    throw new Error("simple-git is not available in the browser build");
}

export type SimpleGit = never;

export function simpleGit(..._args: any[]): never {
    notAvailable();
}
