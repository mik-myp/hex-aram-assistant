const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][\dA-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][\dA-Za-z-]*))*))?(?:\+[\dA-Za-z-]+(?:\.[\dA-Za-z-]+)*)?$/

function parseVersion(raw: string): RegExpExecArray | null {
  const version = raw.trim().replace(/^[vV]/, '')
  return version.length <= 64 ? SEMVER.exec(version) : null
}

export function normalizeVersion(raw: string): string {
  return parseVersion(raw)?.[0] ?? ''
}

export function isPrereleaseVersion(raw: string): boolean {
  return Boolean(parseVersion(raw)?.[4])
}

function compareIdentifier(left: string, right: string): -1 | 0 | 1 {
  if (left === right) return 0
  const leftNumeric = /^\d+$/.test(left)
  const rightNumeric = /^\d+$/.test(right)
  if (leftNumeric && rightNumeric && left.length !== right.length)
    return left.length > right.length ? 1 : -1
  if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1
  return left > right ? 1 : -1
}

export function compareSemver(left: string, right: string): -1 | 0 | 1 {
  const leftVersion = parseVersion(left)
  const rightVersion = parseVersion(right)
  if (!leftVersion || !rightVersion) throw new Error('无效的 SemVer 版本号')
  for (const index of [1, 2, 3]) {
    const compared = compareIdentifier(leftVersion[index], rightVersion[index])
    if (compared) return compared
  }
  const leftPrerelease = leftVersion[4]?.split('.') ?? []
  const rightPrerelease = rightVersion[4]?.split('.') ?? []
  if (!leftPrerelease.length || !rightPrerelease.length) {
    return leftPrerelease.length === rightPrerelease.length ? 0 : leftPrerelease.length ? -1 : 1
  }
  for (let index = 0; index < Math.max(leftPrerelease.length, rightPrerelease.length); index++) {
    if (leftPrerelease[index] === undefined) return -1
    if (rightPrerelease[index] === undefined) return 1
    const compared = compareIdentifier(leftPrerelease[index], rightPrerelease[index])
    if (compared) return compared
  }
  return 0
}
