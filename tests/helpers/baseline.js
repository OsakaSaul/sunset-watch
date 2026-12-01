// The 22 starting entries. Tests of the jobs and of the diff logic run on this fixed list, so that adding a real service
// to data/registry.json never changes what they expect. Tests about the real registry read the real file.
export function baselineOf(registry) {
  return { ...registry, apis: registry.apis.filter((a) => registry.copied.baseline_ids.includes(a.id)) };
}
