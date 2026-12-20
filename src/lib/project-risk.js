// Row 6042: one risk score for a saved project's items (src/lib/project-check.js), from riskScore() in public/scan/score.js,
// so a repository, a website and a set of dependency files are scored the same way as the Scan page, the MCP and the CLI.
//   api      ended | scheduled | moved                     -> the API rules
//   runtime  ended | scheduled                             -> the runtime rules
//   package  deprecated | behind                           -> the package rules (repository and dependency-file checks
//                                                             do not look up vulnerabilities, so none are counted)
//   library  (a website)  ended | scheduled               -> the runtime rules: a front-end library or server past its end
//            vulnerable                                    -> a vulnerable package version; the site check keeps the count,
//                                                             not the severity, so it counts as medium (unknown severity)
//            deprecated | behind                           -> the package rules
import { riskScore } from '../../public/scan/score.js';

const RT = new Set(['ended', 'scheduled']);
export const OPEN = new Set(['ended', 'scheduled', 'moved', 'deprecated', 'vulnerable']);

export function projectRisk(items) {
  return riskScore((items || []).map((i) => {
    if (i.kind === 'api') return { type: 'api', id: String(i.key || '').slice(4), name: String(i.name || '').replace(/ API$/, ''), status: i.status };
    if (i.kind === 'runtime' && RT.has(i.status)) return { type: 'runtime', product: i.name, version: i.version, name: `${i.name} ${i.version}`, status: i.status };
    if (i.kind === 'package' && i.status === 'vulnerable') return { type: 'package', eco: i.eco, name: i.name, version: i.version, vulns: [{ severity: 'medium' }] };   // row 6043
    if (i.kind === 'package' && (i.status === 'deprecated' || i.status === 'behind')) return { type: 'package', eco: i.eco, name: i.name, version: i.version, deprecated: i.status === 'deprecated', behind: i.status === 'behind' };
    if (i.kind === 'library') {
      if (RT.has(i.status)) return { type: 'runtime', product: i.name, version: i.version, name: `${i.name}${i.version ? ` ${i.version}` : ''}`, status: i.status };
      if (i.status === 'vulnerable') return { type: 'package', eco: 'site', name: i.name, version: i.version, vulns: [{ severity: 'medium' }] };
      if (i.status === 'deprecated' || i.status === 'behind') return { type: 'package', eco: 'site', name: i.name, version: i.version, deprecated: i.status === 'deprecated', behind: i.status === 'behind' };
    }
    return null;
  }));
}

// Findings still open: anything ended, scheduled to end, moved, deprecated or vulnerable ("behind" alone is not one).
export const openFindings = (items) => (items || []).filter((i) => OPEN.has(i.status)).length;
