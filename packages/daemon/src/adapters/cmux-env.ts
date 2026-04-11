import { execa } from 'execa'

const CMUX_BIN =
  process.env.CMUX_BIN ??
  '/Applications/cmux.app/Contents/Resources/bin/cmux'

export interface CmuxEnv {
  surfaceId: string
  workspaceId: string
}

export interface CmuxRefs {
  surfaceRef: string
  workspaceRef: string
}

interface PaneEntry {
  paneId: string
  sessionName: string
}

/**
 * Read CMUX_SURFACE_ID and CMUX_WORKSPACE_ID from multiple processes in a
 * single subprocess call. Uses macOS `sysctl(KERN_PROCARGS2)` via Python3
 * ctypes to read process environment variables.
 */
export async function readCmuxEnvBatch(pids: number[]): Promise<Map<number, CmuxEnv>> {
  if (pids.length === 0) return new Map()

  try {
    const { stdout } = await execa('python3', ['-c', PYTHON_SCRIPT, ...pids.map(String)])
    const parsed = JSON.parse(stdout) as Record<string, { surfaceId: string; workspaceId: string }>
    const result = new Map<number, CmuxEnv>()
    for (const [pidStr, env] of Object.entries(parsed)) {
      result.set(parseInt(pidStr, 10), env)
    }
    return result
  } catch {
    return new Map()
  }
}

/**
 * Resolve CMUX surface/workspace UUIDs to refs (e.g., "surface:5", "workspace:1")
 * by calling `cmux identify` with the env vars set.
 */
export async function resolveCmuxRefs(surfaceId: string, workspaceId: string): Promise<CmuxRefs | null> {
  try {
    const { stdout } = await execa(CMUX_BIN, ['identify'], {
      env: {
        ...process.env,
        CMUX_SURFACE_ID: surfaceId,
        CMUX_WORKSPACE_ID: workspaceId,
      },
    })
    const json = JSON.parse(stdout)
    const caller = json?.caller
    if (!caller?.surface_ref || !caller?.workspace_ref) return null
    return { surfaceRef: caller.surface_ref, workspaceRef: caller.workspace_ref }
  } catch {
    return null
  }
}

/**
 * Given a Claude process PID, look up its CMUX env vars and match to a known
 * pane entry. Returns the matching pane entry or null.
 */
export async function matchClaudePidToPane(
  pid: number,
  envMap: Map<number, CmuxEnv>,
  paneEntries: PaneEntry[],
): Promise<PaneEntry | null> {
  const env = envMap.get(pid)
  if (!env) return null

  const refs = await resolveCmuxRefs(env.surfaceId, env.workspaceId)
  if (!refs) return null

  // Match: paneId is "cmux:workspace:N:surface:M", surfaceRef is "surface:M"
  return paneEntries.find(p => p.paneId.includes(refs.surfaceRef)) ?? null
}

// ---- Python helper ----------------------------------------------------------

const PYTHON_SCRIPT = `
import ctypes, ctypes.util, struct, json, sys

libc = ctypes.CDLL(ctypes.util.find_library('c'))
results = {}
for pid in (int(p) for p in sys.argv[1:]):
    buf_size = ctypes.c_size_t(131072)
    buf = ctypes.create_string_buffer(buf_size.value)
    mib = (ctypes.c_int * 3)(1, 49, pid)
    if libc.sysctl(mib, 3, buf, ctypes.byref(buf_size), None, 0) != 0:
        continue
    raw = buf.raw[:buf_size.value]
    rest = raw[4:]
    pos = 0
    env = {}
    while pos < len(rest):
        end = rest.find(b'\\x00', pos)
        if end == -1:
            break
        if end > pos:
            s = rest[pos:end]
            if b'CMUX_SURFACE_ID=' in s:
                env['surfaceId'] = s.split(b'=', 1)[1].decode()
            elif b'CMUX_WORKSPACE_ID=' in s:
                env['workspaceId'] = s.split(b'=', 1)[1].decode()
        pos = end + 1
    if 'surfaceId' in env and 'workspaceId' in env:
        results[str(pid)] = env
print(json.dumps(results))
`.trim()
