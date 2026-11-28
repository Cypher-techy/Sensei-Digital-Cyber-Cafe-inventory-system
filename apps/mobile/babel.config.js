module.exports = function (api) {
  api.cache(true);
  return {
    presets: [["babel-preset-expo", { jsxImportSource: "react" }]],
    plugins: [
      [
        "module-resolver",
        {
          alias: {
            "@": "./src",
            "@sensei/shared": "../../packages/shared/src/index.ts",
            "@sensei/api-client": "../../packages/api-client/src/index.ts",
          },
          extensions: [".ts", ".tsx", ".js", ".jsx", ".json"],
        },
      ],
      "react-native-reanimated/plugin",
    ],
  };
};
