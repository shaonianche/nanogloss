const valueParser = require("postcss-value-parser")

const DEFAULTS = {
  fromPrefix: "--tw-",
  toPrefix: "--ng-tw-",
}

function renameVarName(varName, fromPrefix, toPrefix) {
  if (!varName.startsWith(fromPrefix))
    return varName
  return toPrefix + varName.slice(fromPrefix.length)
}

/**
 * Walk a declaration value and rewrite `--from-...` tokens inside `var(...)` references
 * as well as bare property names (e.g. `transition-property: --tw-gradient-from`).
 */
function rewriteValueVars(rawValue, fromPrefix, toPrefix) {
  const ast = valueParser(rawValue)

  const visit = (nodes) => {
    for (const node of nodes) {
      if (node.type === "word" && node.value.startsWith(fromPrefix)) {
        node.value = renameVarName(node.value, fromPrefix, toPrefix)
      }
      else if (node.type === "function") {
        visit(node.nodes)
      }
    }
  }

  visit(ast.nodes)
  return ast.toString()
}

/**
 * PostCSS plugin to rename custom properties and their references.
 *
 * Needed because CSS custom properties inherit into shadow DOM: without renaming,
 * a host page's `--tw-*` values would be visible to our shadow-root styles.
 */
module.exports = (opts = {}) => {
  const { fromPrefix, toPrefix } = { ...DEFAULTS, ...opts }

  return {
    postcssPlugin: "postcss-rename-custom-props",
    Once(root) {
      // 1) Rename @property --tw-... rules
      root.walkAtRules((at) => {
        if (at.name === "property") {
          const param = at.params.trim()
          if (param.startsWith(fromPrefix)) {
            at.params = renameVarName(param, fromPrefix, toPrefix)
          }
        }
      })

      // 2) Rename declarations: property names and their values
      root.walkDecls((decl) => {
        // 2a) Custom property definitions such as --tw-foo: ...
        if (decl.prop.startsWith(fromPrefix)) {
          decl.prop = renameVarName(decl.prop, fromPrefix, toPrefix)
        }

        // 2b) var(--tw-...) references and bare --tw-* property names inside values
        if (decl.value && decl.value.includes(fromPrefix)) {
          decl.value = rewriteValueVars(decl.value, fromPrefix, toPrefix)
        }
      })
    },
  }
}

module.exports.postcss = true