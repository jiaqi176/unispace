const {readFileSync} = require('node:fs');
const {dirname, join} = require('node:path');

const packageName = 'lucide-react-native';

module.exports = function ({types}) {
  const manifestPath = require.resolve(packageName + '/package.json');
  const nativeEntry = require(manifestPath)['react-native'];
  const entrySource = readFileSync(join(dirname(manifestPath), nativeEntry), 'utf8');
  const entryDirectory = nativeEntry.slice(0, nativeEntry.lastIndexOf('/'));
  const iconPaths = new Map();
  for (const [, exports, iconFile] of entrySource.matchAll(/^export \{([^}]+)\} from '\.\/(icons\/[^']+\.js)';/gm)) {
    for (const [, name] of exports.matchAll(/\bdefault as (\w+)\b/g)) {
      iconPaths.set(name, [packageName, entryDirectory, iconFile].join('/'));
    }
  }

  return {
    name: 'unispace-lucide-imports',
    visitor: {
      ImportDeclaration(path) {
        if (path.node.source.value !== packageName || path.node.importKind === 'type') return;
        const directImports = [];
        const remaining = [];
        for (const specifier of path.node.specifiers) {
          const iconPath = types.isImportSpecifier(specifier) && specifier.importKind !== 'type'
            && iconPaths.get(specifier.imported.name);
          if (iconPath) {
            directImports.push(types.importDeclaration(
              [types.importDefaultSpecifier(specifier.local)], types.stringLiteral(iconPath),
            ));
          } else {
            remaining.push(specifier);
          }
        }
        if (directImports.length === 0) return;
        if (remaining.length) directImports.push(types.importDeclaration(remaining, path.node.source));
        path.replaceWithMultiple(directImports);
      },
    },
  };
};
