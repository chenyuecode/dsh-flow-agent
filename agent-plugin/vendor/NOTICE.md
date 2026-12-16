# FlowChart

This package includes the layout, text metrics and SVG renderer from Oliver13211's [dsh-plugin-flowchart](https://github.com/Oliver13211/dsh-plugin-flowchart/tree/1046f986a2de4d8c3be7f6ae3543df1706d1d762), revision `1046f986a2de4d8c3be7f6ae3543df1706d1d762`. See the accompanying MIT license.

## Mind maps

This plugin extends the two-sided layout with an optional per-branch side override. Existing mind maps use Markmap's original split to seed their saved assignments.

The offline mind-map renderer uses the two-sided layout from [Markmap](https://github.com/markmap/markmap). The vendored ES module bundles the named `layoutTwoSided` export from `@markmap/render` 1.1.2 with `@markmap/core` 1.1.2, `d3-flextree` 2.1.2 and `d3-hierarchy` 1.1.9. The source packages were bundled using esbuild 0.27.3 with tree shaking, ESM output, the ES2022 target and module-first resolution. Copyright and license texts are included in the module and in [MARKMAP-LICENSES.txt](MARKMAP-LICENSES.txt).
