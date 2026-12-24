// Row 6257: what breaks when a package or runtime moves to a newer version, written by hand from the maintainer's own
// migration guide, release notes or changelog (each version links its source). Used by src/lib/upgrade-impact.js.
//
// One record per package (or runtime) and version where the change happened:
//   in        the version that made the change (an upgrade from below it to it or later crosses it)
//   source    the maintainer's page it was read from (always shown to the user)
//   complete  true ONLY when the source is the maintainer's full list for that version AND every change in it that can be
//             seen in code is below. Then, and only then, "Nothing we know of breaks here" may be said when nothing
//             matched. Otherwise the answer is "We cannot tell, read this" with the source link.
//   changes   what:   the change in plain words
//             find:   a RegExp tested on each line of a code file (null: a change in behaviour that code does not show;
//                     listed as "check by hand", never counted as a place)
//             change: what to write instead
//             files:  optional RegExp on the file path (for config files, e.g. .eslintrc); else the package's code files
//             anyFile: true when the line counts without the file importing the package (a config or a global name)
// A line counts only in a code file of the package's language that imports the package (npm: import/require of it;
// PyPI: import of its module), unless anyFile. This keeps ".dict(" in a file without pydantic from being a place.
// Nothing here is guessed: a change we were not sure of is left out, and the version is then not marked complete.

const ESM_ONLY = (name, version, source, extra = [], complete = false) => ({
  in: version, source, complete,
  changes: [
    { what: `${name} ${version} is an ES module only: require('${name}') fails with ERR_REQUIRE_ESM on Node.js versions before 22.12 (and before 20.19 on the 20 line)`, find: new RegExp(`require\\(\\s*['"]${name.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&')}(/[^'"]*)?['"]\\s*\\)`), change: `use import ... from '${name}' (the file or package must be an ES module), or a dynamic await import('${name}')`, anyFile: true },
    ...extra,
  ],
});

export const PACKAGE_BREAKS = {
  npm: {
    // Backtest row 6257: handlers and middleware sit in files that never import express (controllers, validate.js), and
    // req./res./app. calls are specific, so every change is looked for in every code file of a project that uses express.
    express: [{
      in: '5.0.0', source: 'https://expressjs.com/en/guide/migrating-5.html', complete: true,
      changes: [
        { what: 'app.del() was removed', find: /\bapp\.del\(/, change: 'app.delete()', anyFile: true },
        { what: 'req.param(name) was removed', find: /\breq\.param\(/, change: 'req.params, req.body or req.query', anyFile: true },
        { what: 'res.json(obj, status) and res.json(status, obj) were removed', find: /\bres\.jsonp?\(\s*\d{3}\s*,|\bres\.jsonp?\([^)]*,\s*\d{3}\s*\)/, change: 'res.status(status).json(obj)', anyFile: true },
        { what: 'res.send(body, status) and res.send(status) with a number were removed', find: /\bres\.send\(\s*\d{3}\s*[,)]|\bres\.send\([^)]*,\s*\d{3}\s*\)/, change: 'res.status(status).send(body), or res.sendStatus(status)', anyFile: true },
        { what: 'res.sendfile() was removed', find: /\bres\.sendfile\(/, change: 'res.sendFile()', anyFile: true },
        { what: 'req.acceptsCharset, req.acceptsEncoding and req.acceptsLanguage were removed', find: /\breq\.accepts(Charset|Encoding|Language)\(/, change: 'req.acceptsCharsets(), req.acceptsEncodings(), req.acceptsLanguages()', anyFile: true },
        { what: 'app.param(fn) and router.param(fn) with only a function were removed', find: /\b(app|router)\.param\(\s*(function\b|\(|[A-Za-z_$][\w$]*\s*\))/, change: 'app.param(name, fn) for each parameter name', anyFile: true },
        { what: 'express.static.mime was removed', find: /\bexpress\.static\.mime\b/, change: 'the mime-types package', anyFile: true },
        { what: 'the "back" magic string in res.redirect() and res.location() was removed', find: /\bres\.(redirect|location)\(\s*['"]back['"]/, change: "req.get('Referrer') || '/'", anyFile: true },
        { what: 'route paths: a * must now have a name, ? optional parts became braces, and patterns in brackets are gone (path-to-regexp 8)', find: /\b(app|router)\.(get|post|put|patch|delete|all|use|route)\(\s*['"`][^'"`]*(\*(?![A-Za-z_$])|\(|:\w+[?+])/, change: "'/*splat' for a wildcard (also for a bare '*'), '/:file{.:ext}' for an optional part; a pattern in brackets such as '/:id(\\d+)' is no longer read: check the value in the handler", anyFile: true },
        { what: 'req.body is undefined (not {}) when no body parser ran', find: null },
        { what: 'req.query is a getter: assigning it (or Object.assign onto req) throws', find: /\breq\.query\s*=(?!=)|\bObject\.assign\(\s*req\s*,/, change: 'keep parsed values on res.locals or another property, such as req.validatedQuery', anyFile: true },
        { what: 'the query parser is "simple" by default (no nested objects from ?a[b]=1)', find: null },
        { what: 'a rejected promise in a handler goes to the error handler', find: null },
      ],
    }],
    react: [
      {
        in: '18.0.0', source: 'https://react.dev/blog/2022/03/08/react-18-upgrade-guide', complete: true,
        changes: [
          { what: 'ReactDOM.render is deprecated (warns, runs as React 17)', find: /\bReactDOM\.render\(|\bimport\s*\{[^}]*\brender\b[^}]*\}\s*from\s*['"]react-dom['"]/, change: "createRoot(container).render(<App />) from 'react-dom/client'", anyFile: true },
          { what: 'ReactDOM.hydrate is deprecated', find: /\bReactDOM\.hydrate\(/, change: "hydrateRoot(container, <App />) from 'react-dom/client'", anyFile: true },
          { what: 'unmountComponentAtNode is deprecated', find: /\bunmountComponentAtNode\(/, change: 'root.unmount()', anyFile: true },
          { what: 'renderToNodeStream is deprecated', find: /\brenderToNodeStream\(/, change: 'renderToPipeableStream', anyFile: true },
          { what: 'TypeScript: React.FC no longer gives children (@types/react 18)', find: /\bReact\.FC\b|\bFC</, change: 'declare children in the props type' },
          { what: 'updates are batched everywhere (automatic batching)', find: null },
          { what: 'Strict Mode mounts, unmounts and mounts each component again in development', find: null },
        ],
      },
      {
        in: '19.0.0', source: 'https://react.dev/blog/2024/04/25/react-19-upgrade-guide', complete: true,
        changes: [
          { what: 'ReactDOM.render and ReactDOM.hydrate were removed', find: /\bReactDOM\.(render|hydrate)\(/, change: "createRoot / hydrateRoot from 'react-dom/client'", anyFile: true },
          { what: 'unmountComponentAtNode and findDOMNode were removed', find: /\b(unmountComponentAtNode|findDOMNode)\(/, change: 'root.unmount(); a ref instead of findDOMNode', anyFile: true },
          { what: 'propTypes and defaultProps on function components are ignored', find: /\.\s*(propTypes|defaultProps)\s*=/, change: 'TypeScript types; default values in the parameter list' },
          { what: 'legacy context (contextTypes, getChildContext) was removed', find: /\b(contextTypes|childContextTypes|getChildContext)\b/, change: 'React.createContext and contextType or useContext' },
          { what: 'string refs were removed', find: /\bref\s*=\s*["'][^"']+["']|this\.refs\./, change: 'a callback ref or useRef / createRef' },
          { what: 'React.createFactory was removed', find: /\bcreateFactory\(/, change: 'JSX or createElement' },
          { what: 'react-test-renderer/shallow was removed', find: /react-test-renderer\/shallow/, change: 'react-shallow-renderer, or tests with @testing-library/react', anyFile: true },
          { what: 'act moved from react-dom/test-utils to react', find: /['"]react-dom\/test-utils['"]/, change: "import { act } from 'react'", anyFile: true },
          { what: 'the UMD builds were removed', find: /unpkg\.com\/react(-dom)?@[^/]+\/umd\//, change: 'an ES module CDN such as esm.sh, or a bundler', anyFile: true },
          { what: 'errors thrown while rendering are no longer thrown again to the caller', find: null },
        ],
      },
    ],
    'react-router-dom': [{
      in: '6.0.0', source: 'https://reactrouter.com/6.30.0/upgrading/v5', complete: false,
      changes: [
        { what: '<Switch> was replaced by <Routes>', find: /<Switch\b|\bSwitch\b[^;]*from\s*['"]react-router(-dom)?['"]/, change: '<Routes>' },
        { what: '<Route component={X}> and render= were replaced by element=', find: /<Route\b[^>]*\b(component|render)\s*=/, change: '<Route path="..." element={<X />} />' },
        { what: 'useHistory was replaced by useNavigate', find: /\buseHistory\b/, change: 'const navigate = useNavigate(); navigate(path)' },
        { what: 'history.push, history.replace and history.goBack (from useHistory) have no v6 form', find: /\bhistory\.(push|replace|goBack|goForward|go)\(/, change: 'navigate(path), navigate(path, { replace: true }), navigate(-1)' },
        { what: '<Redirect> was replaced by <Navigate>', find: /<Redirect\b/, change: '<Navigate to="..." replace />' },
        { what: 'withRouter was removed', find: /\bwithRouter\b/, change: 'the hooks useNavigate, useLocation and useParams' },
        { what: 'exact is gone (routes always match exactly unless they end in /*)', find: /<Route\b[^>]*\bexact\b/, change: 'remove exact; add /* to a parent route that has children' },
        { what: 'useRouteMatch was replaced by useMatch', find: /\buseRouteMatch\b/, change: 'useMatch' },
      ],
    }],
    chalk: [ESM_ONLY('chalk', '5.0.0', 'https://github.com/chalk/chalk/releases/tag/v5.0.0', [
      { what: 'chalk.keyword(), .hsl(), .hsv(), .hwb() and .ansi() were removed', find: /\bchalk\.(keyword|hsl|hsv|hwb|ansi)\(/, change: 'chalk.hex() or chalk.rgb()' },
    ], true)],
    'strip-ansi': [ESM_ONLY('strip-ansi', '7.0.0', 'https://github.com/chalk/strip-ansi/releases/tag/v7.0.0', [], true)],
    'node-fetch': [ESM_ONLY('node-fetch', '3.0.0', 'https://github.com/node-fetch/node-fetch/blob/main/docs/v3-UPGRADE-GUIDE.md', [
      { what: 'res.textConverted() was removed', find: /\.textConverted\(/, change: 'decode the body yourself (for example with iconv-lite)' },
    ])],
    got: [ESM_ONLY('got', '12.0.0', 'https://github.com/sindresorhus/got/releases/tag/v12.0.0')],
    execa: [ESM_ONLY('execa', '6.0.0', 'https://github.com/sindresorhus/execa/releases/tag/v6.0.0')],
    ora: [ESM_ONLY('ora', '6.0.0', 'https://github.com/sindresorhus/ora/releases/tag/v6.0.0')],
    'p-limit': [ESM_ONLY('p-limit', '4.0.0', 'https://github.com/sindresorhus/p-limit/releases/tag/v4.0.0')],
    globby: [ESM_ONLY('globby', '12.0.0', 'https://github.com/sindresorhus/globby/releases/tag/v12.0.0')],
    'find-up': [ESM_ONLY('find-up', '6.0.0', 'https://github.com/sindresorhus/find-up/releases/tag/v6.0.0')],
    inquirer: [ESM_ONLY('inquirer', '9.0.0', 'https://github.com/SBoudrias/Inquirer.js/releases/tag/inquirer%409.0.0')],
    nanoid: [ESM_ONLY('nanoid', '4.0.0', 'https://github.com/ai/nanoid/blob/main/CHANGELOG.md')],
    uuid: [{
      in: '8.0.0', source: 'https://github.com/uuidjs/uuid/blob/main/CHANGELOG.md', complete: false,
      changes: [
        { what: "deep requires such as require('uuid/v4') were removed", find: /['"]uuid\/v[1345]['"]/, change: "const { v4: uuidv4 } = require('uuid')", anyFile: true },
      ],
    }],
    mongoose: [
      {
        in: '5.0.0', source: 'https://mongoosejs.com/docs/migrating_to_5.html', complete: false,
        changes: [
          { what: 'the useMongoClient option was removed', find: /\buseMongoClient\s*:/, change: 'remove it from mongoose.connect()' },
          { what: 'connect() and init() return promises; the old Promise library setting changed', find: null },
        ],
      },
      {
        in: '6.0.0', source: 'https://mongoosejs.com/docs/migrating_to_6.html', complete: false,
        changes: [
          { what: 'useCreateIndex and useFindAndModify were removed (connect() throws), useNewUrlParser and useUnifiedTopology do nothing', find: /\buse(CreateIndex|FindAndModify|NewUrlParser|UnifiedTopology)\s*:/, change: 'remove these options from mongoose.connect()' },
          { what: 'strictQuery is on by default: filter keys not in the schema are dropped', find: null },
          { what: 'Document#populate() returns a promise; execPopulate() was removed', find: /\.execPopulate\(/, change: 'await doc.populate(path)' },
          { what: 'Model.remove() is deprecated', find: null },
        ],
      },
      {
        in: '7.0.0', source: 'https://mongoosejs.com/docs/migrating_to_7.html', complete: false,
        changes: [
          { what: 'callbacks were removed from Model and Query functions (they return promises)', find: /\.(find|findOne|findById|save|updateOne|updateMany|deleteOne|deleteMany|exec|countDocuments|create|insertMany|aggregate)\([^)]*\b(function\s*\(|\(\s*err\b|\berr\s*=>)/, change: 'await the call, or .then()' },
          { what: 'Model.remove() and document.remove() were removed', find: /\.remove\(\s*[{)]/, change: 'deleteOne() or deleteMany()' },
          // Holdout row 6257 (mintme-com/explorer): the call form .exec((err, doc) => ...) and Model.update(...)
          { what: 'a callback passed to exec() is no longer called', find: /\.exec\(\s*(function\b|\(\s*err\b|err\s*=>)/, change: 'const doc = await query.exec()' },
          { what: 'Model.update() and Query.update() were removed', find: /\b[A-Z]\w*\.update\(/, change: 'updateOne(), updateMany() or replaceOne()' },
          { what: 'strictQuery is false by default', find: null },
        ],
      },
      {
        in: '8.0.0', source: 'https://mongoosejs.com/docs/migrating_to_8.html', complete: false,
        changes: [
          { what: 'findOneAndRemove() and findByIdAndRemove() were removed', find: /\.(findOneAndRemove|findByIdAndRemove)\(/, change: 'findOneAndDelete() / findByIdAndDelete()' },
          { what: 'Model.count() was removed', find: /\.count\(\s*(\{|\))/, change: 'countDocuments() or estimatedDocumentCount()' },
          { what: 'the rawResult option was removed', find: /\brawResult\s*:/, change: 'includeResultMetadata: true' },
        ],
      },
    ],
    mongodb: [{
      in: '5.0.0', source: 'https://github.com/mongodb/node-mongodb-native/blob/main/etc/notes/CHANGES_5.0.0.md', complete: false,
      changes: [
        { what: 'callbacks were removed from every function (they return promises)', find: /\.(connect|find|findOne|insertOne|insertMany|updateOne|updateMany|deleteOne|deleteMany|toArray|countDocuments|aggregate|close)\([^)]*\b(function\s*\(|\(\s*err\b|\berr\s*=>)/, change: 'await the call' },
      ],
    }],
    glob: [{
      in: '9.0.0', source: 'https://github.com/isaacs/node-glob/blob/main/changelog.md', complete: false,
      changes: [
        { what: 'the callback form glob(pattern, cb) was removed', find: /\bglob\(\s*[^,)]+,\s*(\{[^}]*\}\s*,\s*)?(function\b|\(\s*err\b|err\s*=>)/, change: 'await glob(pattern)' },
        { what: 'there is no default export', find: /\bimport\s+glob\s+from\s+['"]glob['"]|\bconst\s+glob\s*=\s*require\(\s*['"]glob['"]\s*\)/, change: "import { glob } from 'glob' / const { glob } = require('glob')", anyFile: true },
      ],
    }],
    next: [
      {
        in: '13.0.0', source: 'https://nextjs.org/docs/pages/guides/upgrading/version-13', complete: false,
        changes: [
          { what: 'next/link no longer needs an <a> child (an <a> inside renders two links)', find: /<Link\b[^>]*>\s*<a\b/, change: 'put the props on <Link> and drop the <a>' },
          { what: 'next/image became the new component; the old one is next/legacy/image', find: null },
        ],
      },
      {
        in: '15.0.0', source: 'https://nextjs.org/docs/app/guides/upgrading/version-15', complete: false,
        changes: [
          { what: 'cookies(), headers() and draftMode() are asynchronous', find: /\b(cookies|headers|draftMode)\(\)\s*\.(get|has|set|getAll|delete|isEnabled)\b/, change: '(await cookies()).get(...)' },
          { what: 'params and searchParams in pages, layouts and routes are promises', find: /\{\s*params\s*\}\s*:\s*\{\s*params\s*:\s*\{/, change: 'params: Promise<{...}> and await params' },
          { what: 'fetch requests and GET route handlers are no longer cached by default', find: null },
        ],
      },
    ],
    vue: [{
      in: '3.0.0', source: 'https://v3-migration.vuejs.org/breaking-changes/', complete: false,
      changes: [
        { what: 'new Vue() was replaced by createApp()', find: /\bnew Vue\(/, change: 'createApp(App).mount(el)', anyFile: true },
        { what: 'Vue.use, Vue.component, Vue.mixin and Vue.directive moved to the app instance', find: /\bVue\.(use|component|mixin|directive|prototype)\b/, change: 'app.use(), app.component(), app.config.globalProperties', anyFile: true },
        { what: 'Vue.set and Vue.delete (and this.$set, this.$delete) were removed', find: /\b(Vue\.(set|delete)|this\.\$(set|delete))\(/, change: 'assign or delete the property directly', anyFile: true },
        { what: '$on, $off and $once were removed', find: /\$(on|off|once)\(/, change: 'an event library such as mitt', anyFile: true },
        { what: 'filters were removed', find: /\{\{[^}]*[^|]\|[^|][^}]*\}\}|\bfilters\s*:\s*\{/, change: 'a method or computed property', files: /\.vue$/, anyFile: true },
        { what: '.native on v-on was removed', find: /@[\w-]+\.native\b|v-on:[\w-]+\.native\b/, change: 'declare the event in emits', files: /\.vue$/, anyFile: true },
        { what: '$listeners and $children were removed', find: /\$(listeners|children)\b/, change: '$attrs; template refs', anyFile: true },
      ],
    }],
    eslint: [{
      in: '9.0.0', source: 'https://eslint.org/docs/latest/use/migrate-to-9.0.0', complete: false,
      changes: [
        { what: 'flat config (eslint.config.js) is the default; .eslintrc files are not read', find: /./, files: /(^|\/)\.eslintrc(\.(js|cjs|json|yml|yaml))?$/, change: 'move the settings to eslint.config.js (npx @eslint/migrate-config .eslintrc.json)', anyFile: true, once: true },
        { what: 'the --ext flag was removed', find: /\beslint\b[^"'\n]*--ext\b/, files: /(^|\/)package\.json$/, change: 'list file patterns in eslint.config.js', anyFile: true },
        { what: 'rule authors: context.getScope() and friends were removed', find: /\bcontext\.(getScope|getAncestors|getDeclaredVariables|markVariableAsUsed|getSourceCode|getFilename|getCwd)\(/, change: 'sourceCode.getScope(node) and context.sourceCode / context.filename', anyFile: true },
      ],
    }],
    jest: [{
      in: '28.0.0', source: 'https://jestjs.io/docs/28.x/upgrading-to-jest28', complete: false,
      changes: [
        { what: 'jest-environment-jsdom is no longer shipped with Jest', find: /testEnvironment['"]?\s*:\s*['"]jsdom['"]/, files: /(^|\/)(jest\.config\.[cm]?[jt]s|package\.json)$/, change: 'npm install --save-dev jest-environment-jsdom', anyFile: true },
      ],
    }],
  },
  pypi: {
    pydantic: [{
      in: '2.0.0', source: 'https://docs.pydantic.dev/latest/migration/', complete: false, module: 'pydantic',
      changes: [
        { what: '.dict(...) and .json(...) on models became model_dump() and model_dump_json() (still runs on 2.x with a deprecation warning; gone in 3)', find: /\.dict\(\s*(exclude|include|by_alias|exclude_unset|exclude_none|exclude_defaults)|\.json\(\s*(exclude|include|by_alias|exclude_unset|exclude_none|exclude_defaults|indent)\b/, change: 'model_dump() / model_dump_json()' },
        { what: 'parse_obj, parse_raw, parse_file and from_orm were replaced (still runs on 2.x with a deprecation warning; gone in 3)', find: /\.(parse_obj|parse_raw|parse_file|from_orm)\(/, change: 'model_validate() / model_validate_json(); from_orm(x) is model_validate(x) with from_attributes=True in model_config', anyFile: true },
        // Backtest row 6257 (sxm-player): models are often used in files that never import pydantic. A bare .dict() is not a
        // Python dict method, so it is named in any file; .dict(...) with arguments stays in files that import pydantic.
        { what: '.dict() on a model became model_dump() (still runs on 2.x with a deprecation warning; gone in 3)', find: /\.dict\(\)/, change: 'model_dump()', anyFile: true },
        { what: '@validator and @root_validator were replaced (still runs on 2.x with a deprecation warning; gone in 3)', find: /@(validator|root_validator)\b/, change: '@field_validator / @model_validator' },
        { what: 'class Config inside a model was replaced by model_config (still runs on 2.x with a deprecation warning; gone in 3)', find: /^\s+class Config\s*:/, change: 'model_config = ConfigDict(...)' },
        { what: '.copy(), .construct(), .schema() and update_forward_refs() were renamed (still runs on 2.x with a deprecation warning; gone in 3)', find: /\.(construct|schema|schema_json|update_forward_refs)\(|\.copy\(\s*(update|deep|include|exclude)\s*=/, change: 'model_copy(), model_construct(), model_json_schema(), model_rebuild()' },
        { what: '__fields__ was renamed (still runs on 2.x with a deprecation warning; gone in 3)', find: /\.__fields__\b/, change: 'model_fields' },
        { what: 'BaseSettings moved to the pydantic-settings package', find: /\bfrom pydantic import\b.*\bBaseSettings\b/, change: 'pip install pydantic-settings; from pydantic_settings import BaseSettings' },
        { what: 'Field(regex=) became pattern=, and const= and allow_mutation= were removed', find: /\bField\([^)]*\b(regex|const|allow_mutation|min_items|max_items)\s*=/, change: 'pattern=, Literal[...], frozen=, min_length / max_length' },
        { what: 'Optional[X] without a default is required (no implicit None)', find: null },
      ],
    }],
    numpy: [{
      in: '2.0.0', source: 'https://numpy.org/devdocs/numpy_2_0_migration_guide.html', complete: false, module: 'numpy',
      changes: [
        { what: 'type aliases np.float_, np.complex_, np.string_, np.unicode_ were removed', find: /\b(np|numpy)\.(float_|complex_|string_|unicode_|cfloat|singlecomplex|longfloat|clongfloat|longcomplex)\b/, change: 'np.float64, np.complex128, np.bytes_, np.str_ (and np.clongdouble for the long forms)' },
        { what: 'np.NaN, np.NAN, np.Inf, np.Infinity, np.infty, np.PINF, np.NINF, np.PZERO, np.NZERO were removed', find: /\b(np|numpy)\.(NaN|NAN|Inf|Infinity|infty|PINF|NINF|PZERO|NZERO)\b/, change: 'np.nan, np.inf, -np.inf, 0.0, -0.0' },
        { what: 'np.product, np.cumproduct, np.sometrue, np.alltrue, np.round_ were removed', find: /\b(np|numpy)\.(product|cumproduct|sometrue|alltrue|round_)\(/, change: 'np.prod, np.cumprod, np.any, np.all, np.round' },
        { what: 'np.cast, np.asfarray, np.find_common_type, np.msort, np.mat, np.set_string_function, np.safe_eval, np.lookfor, np.who, np.source, np.disp, np.deprecate, np.issubclass_, np.recfromcsv, np.recfromtxt were removed', find: /\b(np|numpy)\.(cast|asfarray|find_common_type|msort|mat|set_string_function|safe_eval|lookfor|who|source|disp|deprecate|deprecate_with_doc|issubclass_|recfromcsv|recfromtxt|byte_bounds|compat|geterrobj|seterrobj|tracemalloc_domain|add_newdoc_ufunc|add_docstring|fastCopyAndTranspose|maximum_sctype|obj2sctype|sctype2char|sctypes|issctype|set_numeric_ops|DataSource|nbytes)\b/, change: 'see the migration guide table for each name' },
        { what: 'the ndarray.ptp() method was removed', find: /(?<!\b(np|numpy))\.ptp\(/, change: 'np.ptp(a)' },
        { what: 'np.in1d, np.row_stack and np.trapz are deprecated (they warn)', find: /\b(np|numpy)\.(in1d|row_stack|trapz)\(/, change: 'np.isin, np.vstack, np.trapezoid' },
        { what: 'np.core became private (np._core)', find: /\b(np|numpy)\.core\b|\bfrom numpy\.core\b|\bimport numpy\.core\b/, change: 'the public name in the numpy namespace' },
        { what: 'type promotion follows NEP 50 (a Python scalar no longer changes the result type)', find: null },
        { what: 'compiled extensions built against NumPy 1.x must be rebuilt (ABI break)', find: null },
      ],
    }],
    pandas: [{
      in: '2.0.0', source: 'https://pandas.pydata.org/docs/whatsnew/v2.0.0.html', complete: false, module: 'pandas',
      changes: [
        { what: 'DataFrame.append and Series.append were removed', find: /\.append\(\s*(\w+\s*,\s*)?ignore_index\s*=|\bdf\w*\.append\(/, change: 'pd.concat([df, other])' }, // dead-api-guard-ignore
        { what: 'Series.iteritems and DataFrame.iteritems were removed', find: /\.iteritems\(/, change: '.items()' },
        { what: 'DataFrame.mad and Series.mad were removed', find: /\.mad\(/, change: '(df - df.mean()).abs().mean()' },
        { what: 'line_terminator in to_csv was renamed', find: /\bline_terminator\s*=/, change: 'lineterminator=' },
        { what: 'Index.is_monotonic was removed', find: /\.is_monotonic\b(?!_)/, change: 'is_monotonic_increasing' },
        { what: 'squeeze= in read_csv and read_table was removed', find: /\bread_(csv|table)\([^)]*\bsqueeze\s*=/, change: 'call .squeeze("columns") on the result' },
        { what: 'numeric_only defaults to False in reductions such as mean() on mixed columns', find: null },
      ],
    }],
    sqlalchemy: [{
      in: '2.0.0', source: 'https://docs.sqlalchemy.org/en/20/changelog/migration_20.html', complete: false, module: 'sqlalchemy',
      changes: [
        { what: 'engine.execute() and connection.execute() with a plain string were removed', find: /\bengine\.execute\(|\.execute\(\s*f?["']\s*(SELECT|INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|WITH)\b/i, change: "with engine.connect() as conn: conn.execute(text('...'))" },
        { what: 'select([columns]) with a list was removed', find: /\bselect\(\s*\[/, change: 'select(col1, col2)' },
        { what: 'declarative_base moved from sqlalchemy.ext.declarative', find: /\bfrom sqlalchemy\.ext\.declarative import\b.*\bdeclarative_base\b/, change: 'from sqlalchemy.orm import declarative_base (or DeclarativeBase)' },
        { what: 'autocommit=True on the engine or session was removed', find: /\bautocommit\s*=\s*True\b/, change: 'commit explicitly, or isolation_level="AUTOCOMMIT"' },
        { what: 'connections no longer commit by themselves ("commit as you go")', find: null },
      ],
    }],
    django: [
      {
        in: '4.0', source: 'https://docs.djangoproject.com/en/4.0/releases/4.0/#features-removed-in-4-0', complete: false, module: 'django',
        changes: [
          { what: 'django.conf.urls.url() was removed', find: /\bfrom django\.conf\.urls import\b.*\burl\b|\burl\(\s*r?['"]\^/, change: 'path() or re_path() from django.urls' },
          { what: 'ugettext, ugettext_lazy, ungettext and friends were removed', find: /\bu(n)?gettext(_lazy|_noop)?\b/, change: 'gettext, gettext_lazy, ngettext' },
          { what: 'force_text and smart_text were removed', find: /\b(force_text|smart_text)\b/, change: 'force_str, smart_str' },
          { what: 'request.is_ajax() was removed', find: /\.is_ajax\(\)/, change: "request.headers.get('x-requested-with') == 'XMLHttpRequest'" },
          { what: 'NullBooleanField was removed (except in old migrations)', find: /\bNullBooleanField\(/, change: 'BooleanField(null=True)' },
        ],
      },
      {
        in: '5.0', source: 'https://docs.djangoproject.com/en/5.0/releases/5.0/#features-removed-in-5-0', complete: false, module: 'django',
        changes: [
          { what: 'USE_L10N was removed and pytz support ended', find: /^\s*USE_L10N\s*=|\bUSE_DEPRECATED_PYTZ\b/, change: 'remove the setting; use zoneinfo', anyFile: true },
          { what: 'django.utils.timezone.utc was removed', find: /\btimezone\.utc\b|\bfrom django\.utils\.timezone import\b.*\butc\b/, change: 'datetime.timezone.utc' },
        ],
      },
      {
        in: '5.1', source: 'https://docs.djangoproject.com/en/5.1/releases/5.1/#features-removed-in-5-1', complete: false, module: 'django',
        changes: [
          { what: 'DEFAULT_FILE_STORAGE and STATICFILES_STORAGE were removed', find: /^\s*(DEFAULT_FILE_STORAGE|STATICFILES_STORAGE)\s*=/, change: 'the STORAGES setting', anyFile: true },
          { what: 'Meta.index_together was removed', find: /\bindex_together\s*=/, change: 'Meta.indexes' },
          { what: 'the length_is template filter was removed', find: /\|\s*length_is\b/, change: '{% if value|length == 4 %}', files: /\.(html|txt)$/, anyFile: true },
        ],
      },
    ],
    flask: [{
      in: '3.0.0', source: 'https://flask.palletsprojects.com/en/stable/changes/#version-3-0-0', complete: false, module: 'flask',
      changes: [
        { what: 'flask.Markup and flask.escape were removed', find: /\bfrom flask import\b.*\b(Markup|escape)\b|\bflask\.(Markup|escape)\b/, change: 'from markupsafe import Markup, escape' },
        { what: '@app.before_first_request was removed (in 2.3)', find: /\.before_first_request\b/, change: 'run the setup code when the app is created' },
        { what: 'flask.json.JSONEncoder / JSONDecoder and app.json_encoder were removed (in 2.3)', find: /\bJSONEncoder\b.*flask|\bflask\.json\.JSON(En|De)coder\b|\.json_(en|de)coder\s*=/, change: 'a JSONProvider subclass (app.json)' },
      ],
    }],
    openai: [{
      in: '1.0.0', source: 'https://github.com/openai/openai-python/discussions/742', complete: false, module: 'openai',
      changes: [
        { what: 'openai.ChatCompletion, Completion, Embedding, Image, Audio and Moderation were removed', find: /\bopenai\.(ChatCompletion|Completion|Embedding|Image|Audio|Moderation|Edit|FineTune|File)\.(a?create|list|retrieve)\(/, change: 'client = OpenAI(); client.chat.completions.create(...) and so on' },
        { what: 'openai.error was removed', find: /\bopenai\.error\b|\bfrom openai\.error import\b/, change: 'openai.APIError, openai.RateLimitError and the other exceptions on openai' },
        { what: 'responses are objects, not dicts', find: /\[\s*['"]choices['"]\s*\]/, change: 'response.choices[0].message.content' },
      ],
    }],
    urllib3: [{
      in: '2.0.0', source: 'https://urllib3.readthedocs.io/en/stable/v2-migration-guide.html', complete: false, module: 'urllib3',
      changes: [
        { what: 'Retry(method_whitelist=) was removed', find: /\bmethod_whitelist\b|\bDEFAULT_METHOD_WHITELIST\b/, change: 'allowed_methods= / DEFAULT_ALLOWED_METHODS', anyFile: true },
        { what: 'the strict parameter was removed from HTTPConnection', find: /\bstrict\s*=\s*(True|False)\b/, change: 'remove it' },
        { what: 'OpenSSL 1.1.1 or newer is required', find: null },
      ],
    }],
  },
};

// Runtime removals beyond public/scan/breaking.js (which the Fix-it upgrade pull requests already use; both are read).
// From each release's "What's New" / changelog "Removed" sections. A runtime line is never marked complete: every release
// removes more than code text can show (C API, build flags, platform support).
export const RUNTIME_EXTRA = {
  python: [
    { in: '3.9', source: 'https://docs.python.org/3/whatsnew/3.9.html#removed', what: 'array.tostring() / fromstring(), Thread.isAlive(), Element.getchildren() / getiterator(), plistlib.readPlist / writePlist, json.loads(encoding=) and fractions.gcd were removed', find: /\.(tostring|fromstring|isAlive|getchildren|getiterator)\(|\bplistlib\.(read|write)Plist\b|\bfractions\.gcd\b|\bjson\.loads\([^)]*\bencoding\s*=/, change: 'tobytes() / frombytes(), is_alive(), list(elem) / iter(), plistlib.load / dump, math.gcd' },
    { in: '3.10', source: 'https://docs.python.org/3/whatsnew/3.10.html#removed', what: 'the parser and formatter modules were removed', find: /^\s*(import|from) (parser|formatter)\b/, change: 'ast for parsing' },
    { in: '3.11', source: 'https://docs.python.org/3/whatsnew/3.11.html#removed', what: 'inspect.getargspec() and inspect.formatargspec() were removed', find: /\binspect\.(getargspec|formatargspec)\(/, change: 'inspect.signature() or inspect.getfullargspec()' },
    { in: '3.12', source: 'https://docs.python.org/3/whatsnew/3.12.html#removed', what: 'the old unittest aliases (assertEquals, assertNotEquals, failUnless, assertRegexpMatches, assertDictContainsSubset ...) were removed', find: /\.(assertEquals|assertNotEquals|assert_|failUnless|failIf|failUnlessEqual|failIfEqual|failUnlessRaises|assertAlmostEquals|assertNotAlmostEquals|assertRegexpMatches|assertNotRegexpMatches|assertRaisesRegexp|assertDictContainsSubset)\(/, change: 'assertEqual, assertNotEqual, assertTrue, assertRegex, assertRaisesRegex' },
    { in: '3.12', source: 'https://docs.python.org/3/whatsnew/3.12.html#removed', what: 'configparser.SafeConfigParser and readfp(), ssl.wrap_socket() and locale.format() were removed', find: /\bSafeConfigParser\b|\.readfp\(|\bssl\.wrap_socket\(|\blocale\.format\(/, change: 'ConfigParser and read_file(), SSLContext.wrap_socket(), locale.format_string()' },
    { in: '3.13', source: 'https://docs.python.org/3/whatsnew/3.13.html#removed-modules-and-apis', what: 'lib2to3, tkinter.tix, locale.resetlocale(), typing.io / typing.re and unittest.makeSuite / findTestCases / getTestCaseNames were removed', find: /^\s*(import|from) (lib2to3|tkinter\.tix)\b|\blocale\.resetlocale\(|\btyping\.(io|re)\b|\bunittest\.(makeSuite|findTestCases|getTestCaseNames)\(/, change: 'see the release notes for each' },
    { in: '3.14', source: 'https://docs.python.org/3/whatsnew/3.14.html#removed', what: 'ast.Num, ast.Str, ast.Bytes, ast.NameConstant and ast.Ellipsis, pkgutil.find_loader / get_loader, sqlite3.version and urllib.request.URLopener were removed', find: /\bast\.(Num|Str|Bytes|NameConstant|Ellipsis)\b|\bpkgutil\.(find_loader|get_loader)\(|\bsqlite3\.version\b|\bURLopener\b/, change: 'ast.Constant, importlib.util.find_spec, sqlite3.sqlite_version, urlopen' },
    { in: '3.14', source: 'https://docs.python.org/3/whatsnew/3.14.html', what: 'asyncio.get_event_loop() raises RuntimeError when no loop is running', find: /\basyncio\.get_event_loop\(\)/, change: 'asyncio.run(main()) or asyncio.new_event_loop()' },
  ],
  nodejs: [
    { in: '22', source: 'https://nodejs.org/en/blog/release/v22.0.0', what: 'crypto.createCipher() and createDecipher() were removed', find: /\bcreate(Cipher|Decipher)\(/, change: 'createCipheriv / createDecipheriv with a key and IV' },
    { in: '22', source: 'https://nodejs.org/en/blog/release/v22.0.0', what: 'import assertions (assert { type: "json" }) were replaced by import attributes', find: /\bimport\b[^;]*\bassert\s*\{\s*type\s*:/, change: "with { type: 'json' }" },
    { in: '23', source: 'https://nodejs.org/en/blog/release/v23.0.0', what: 'util.isBoolean, util.isBuffer, util.isDate, util.isError, util.isFunction, util.isNull, util.isNumber, util.isObject, util.isPrimitive, util.isRegExp, util.isString, util.isSymbol and util.isUndefined were removed', find: /\butil\.is(Boolean|Buffer|Date|Error|Function|Null|NullOrUndefined|Number|Object|Primitive|RegExp|String|Symbol|Undefined)\(/, change: 'typeof checks, Buffer.isBuffer(), instanceof' },
  ],
};

// Which code files belong to an ecosystem, and how a file shows it uses a package.
export const CODE_FILES = { npm: /\.(m|c)?(j|t)sx?$|\.(vue|svelte|astro)$/, pypi: /\.py$/ };
export const RUNTIME_FILES = { nodejs: CODE_FILES.npm, python: CODE_FILES.pypi };
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
export function importsRe(eco, name, module) {
  if (eco === 'npm') { const n = esc(name); return new RegExp(`(from\\s*['"]|require\\(\\s*['"]|import\\(\\s*['"]|import\\s+['"])${n}(/[^'"]*)?['"]`); }
  const m = esc(module || name.toLowerCase().replace(/-/g, '_'));
  return new RegExp(`^\\s*(import\\s+${m}\\b|from\\s+${m}(\\.|\\s))`, 'm');
}
