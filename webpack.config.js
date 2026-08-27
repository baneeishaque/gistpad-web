const path = require("path");
const webpack = require("webpack");
const CopyPlugin = require("copy-webpack-plugin");

const config = {
  mode: "production",
  entry: "./src/extension.ts",
  externals: {
    vscode: "commonjs vscode"
  },
  resolve: {
    extensions: [".ts", ".js", ".json"]
  },
  node: {
    __filename: false,
    __dirname: false
  },
  module: {
    rules: [
      {
        test: /\.ts$/,
        exclude: /node_modules/,
        use: [
          {
            loader: "ts-loader"
          }
        ]
      }
    ]
  }
};

const nodeConfig = {
  ...config,
  target: "node",
  output: {
    path: path.resolve(__dirname, "dist"),
    filename: "extension.js",
    libraryTarget: "commonjs2",
    devtoolModuleFilenameTemplate: "../[resource-path]"
  },
  resolve: {
    ...config.resolve,
    alias: {
      "@abstractions": path.join(__dirname, "./src/abstractions/node")
    }
  },
  plugins: [
    new CopyPlugin([
      {
        from: path.resolve(
          __dirname,
          "./src/abstractions/node/images/scripts/*"
        ),
        to: path.resolve(__dirname, "./dist/scripts/"),
        flatten: true
      }
    ])
  ]
};

const webConfig = {
  ...config,
  target: "webworker",
  output: {
    path: path.resolve(__dirname, "dist"),
    filename: "extension-web.js",
    libraryTarget: "commonjs2",
    devtoolModuleFilenameTemplate: "../[resource-path]"
  },
  resolve: {
    ...config.resolve,
    alias: {
      "@abstractions": path.join(__dirname, "./src/abstractions/browser"),
      // Route the Node-only GitHub REST client through a fetch-based
      // implementation. `gists` extends `github-base`, so aliasing the base
      // fixes every gist + repo API call on web (and drops `needle` from the
      // bundle). See src/abstractions/browser/github-base.ts.
      "github-base": path.resolve(
        __dirname,
        "src/abstractions/browser/github-base"
      ),
      "simple-git": path.resolve(
        __dirname,
        "src/abstractions/browser/simple-git"
      )
    },
    fallback: {
      assert: require.resolve("assert/"),
      child_process: false,
      // needle only touches `crypto` for HTTP digest auth and multipart
      // uploads. GistPad uses GitHub token auth + JSON payloads (binary
      // uploads route through simple-git, which is stubbed out on web), so
      // crypto is never invoked. Stubbing it avoids pulling in the heavy
      // crypto-browserify -> asn1.js -> `vm` chain.
      crypto: false,
      fs: false, // TODO: Implement file uploading in the browser
      http: require.resolve("stream-http"),
      https: require.resolve("https-browserify"),
      os: require.resolve("os-browserify/browser"),
      path: require.resolve("path-browserify"),
      querystring: require.resolve("querystring-es3"),
      stream: require.resolve("stream-browserify"),
      url: require.resolve("url/"),
      util: require.resolve("util/"),
      zlib: require.resolve("browserify-zlib")
    }
  },
  plugins: [
    // The GitHub API clients (github-base/needle) and their stream/crypto
    // polyfills assume Node's `Buffer` and `process` globals exist. They
    // don't in a Web Worker, so inject them into the web bundle.
    new webpack.ProvidePlugin({
      Buffer: ["buffer", "Buffer"],
      process: "process/browser"
    })
  ]
};

module.exports = [nodeConfig, webConfig];
