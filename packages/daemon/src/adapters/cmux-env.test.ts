import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readCmuxEnvBatch, resolveCmuxRefs, matchClaudePidToPane } from './cmux-env.js'

vi.mock('execa', () => ({
  execa: vi.fn(),
}))

import { execa } from 'execa'
const mockExeca = vi.mocked(execa)

describe('readCmuxEnvBatch', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns env map for processes with CMUX env vars', async () => {
    mockExeca.mockResolvedValueOnce({
      stdout: JSON.stringify({
        '100': { surfaceId: 'AAAA-BBBB', workspaceId: 'CCCC-DDDD' },
        '200': { surfaceId: 'EEEE-FFFF', workspaceId: 'CCCC-DDDD' },
      }),
    } as never)

    const result = await readCmuxEnvBatch([100, 200])
    expect(result.size).toBe(2)
    expect(result.get(100)).toEqual({ surfaceId: 'AAAA-BBBB', workspaceId: 'CCCC-DDDD' })
    expect(result.get(200)).toEqual({ surfaceId: 'EEEE-FFFF', workspaceId: 'CCCC-DDDD' })
    expect(mockExeca).toHaveBeenCalledWith('python3', expect.arrayContaining(['100', '200']))
  })

  it('returns empty map when Python fails', async () => {
    mockExeca.mockRejectedValueOnce(new Error('python3 not found') as never)
    const result = await readCmuxEnvBatch([100])
    expect(result.size).toBe(0)
  })

  it('returns empty map for empty PID list', async () => {
    const result = await readCmuxEnvBatch([])
    expect(result.size).toBe(0)
    expect(mockExeca).not.toHaveBeenCalled()
  })

  it('returns empty map when no processes have CMUX env vars', async () => {
    mockExeca.mockResolvedValueOnce({ stdout: '{}' } as never)
    const result = await readCmuxEnvBatch([100, 200])
    expect(result.size).toBe(0)
  })
})

describe('resolveCmuxRefs', () => {
  beforeEach(() => vi.clearAllMocks())

  it('resolves UUIDs to surface/workspace refs', async () => {
    mockExeca.mockResolvedValueOnce({
      stdout: JSON.stringify({
        caller: { surface_ref: 'surface:5', workspace_ref: 'workspace:1' },
        focused: { surface_ref: 'surface:9', workspace_ref: 'workspace:1' },
      }),
    } as never)

    const result = await resolveCmuxRefs('AAAA-BBBB', 'CCCC-DDDD')
    expect(result).toEqual({ surfaceRef: 'surface:5', workspaceRef: 'workspace:1' })
    expect(mockExeca).toHaveBeenCalledWith(
      expect.stringContaining('cmux'),
      ['identify'],
      expect.objectContaining({
        env: expect.objectContaining({
          CMUX_SURFACE_ID: 'AAAA-BBBB',
          CMUX_WORKSPACE_ID: 'CCCC-DDDD',
        }),
      }),
    )
  })

  it('returns null when cmux identify fails', async () => {
    mockExeca.mockRejectedValueOnce(new Error('cmux not running') as never)
    const result = await resolveCmuxRefs('AAAA', 'BBBB')
    expect(result).toBeNull()
  })

  it('returns null when caller fields are null', async () => {
    mockExeca.mockResolvedValueOnce({
      stdout: JSON.stringify({
        caller: { surface_ref: null, workspace_ref: null },
        focused: { surface_ref: 'surface:1' },
      }),
    } as never)
    const result = await resolveCmuxRefs('AAAA', 'BBBB')
    expect(result).toBeNull()
  })

  it('returns null when JSON is malformed', async () => {
    mockExeca.mockResolvedValueOnce({ stdout: 'not json' } as never)
    const result = await resolveCmuxRefs('AAAA', 'BBBB')
    expect(result).toBeNull()
  })
})

describe('matchClaudePidToPane', () => {
  beforeEach(() => vi.clearAllMocks())

  const paneEntries = [
    { paneId: 'cmux:workspace:1:surface:5', sessionName: 'my-project' },
    { paneId: 'cmux:workspace:1:surface:6', sessionName: 'my-project' },
    { paneId: 'cmux:workspace:2:surface:8', sessionName: 'other' },
  ]

  it('matches a Claude PID to the correct pane', async () => {
    const envMap = new Map([[100, { surfaceId: 'AAAA', workspaceId: 'BBBB' }]])
    // Mock cmux identify → surface:5
    mockExeca.mockResolvedValueOnce({
      stdout: JSON.stringify({
        caller: { surface_ref: 'surface:5', workspace_ref: 'workspace:1' },
      }),
    } as never)

    const result = await matchClaudePidToPane(100, envMap, paneEntries)
    expect(result).toEqual({ paneId: 'cmux:workspace:1:surface:5', sessionName: 'my-project' })
  })

  it('returns null when PID has no CMUX env', async () => {
    const envMap = new Map<number, { surfaceId: string; workspaceId: string }>()
    const result = await matchClaudePidToPane(100, envMap, paneEntries)
    expect(result).toBeNull()
  })

  it('returns null when cmux identify fails', async () => {
    const envMap = new Map([[100, { surfaceId: 'AAAA', workspaceId: 'BBBB' }]])
    mockExeca.mockRejectedValueOnce(new Error('fail') as never)
    const result = await matchClaudePidToPane(100, envMap, paneEntries)
    expect(result).toBeNull()
  })

  it('returns null when surface ref does not match any pane', async () => {
    const envMap = new Map([[100, { surfaceId: 'AAAA', workspaceId: 'BBBB' }]])
    mockExeca.mockResolvedValueOnce({
      stdout: JSON.stringify({
        caller: { surface_ref: 'surface:99', workspace_ref: 'workspace:1' },
      }),
    } as never)
    const result = await matchClaudePidToPane(100, envMap, paneEntries)
    expect(result).toBeNull()
  })
})
