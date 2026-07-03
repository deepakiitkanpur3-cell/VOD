import { readdir, stat, rm } from 'fs/promises';
import { sweepOrphanedUploads } from './upload';

jest.mock('../db/client', () => ({
  db: { query: jest.fn() },
}));

jest.mock('../lib/redis', () => ({
  redis: {
    exists: jest.fn(),
  },
}));

jest.mock('fs/promises', () => ({
  ...jest.requireActual<typeof import('fs/promises')>('fs/promises'),
  readdir: jest.fn(),
  stat:    jest.fn(),
  rm:      jest.fn().mockResolvedValue(undefined),
}));

const mockReaddir = readdir as jest.Mock;
const mockStat    = stat as jest.Mock;
const mockRm      = rm as jest.Mock;
const mockExists  = jest.requireMock('../lib/redis').redis.exists as jest.Mock;

const STALE_MTIME_MS = Date.now() - 60 * 60 * 1000; // 1 hour ago — well past the 10-min margin
const FRESH_MTIME_MS = Date.now();                   // just now

const fakeLog = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
const sweep = () => sweepOrphanedUploads(fakeLog as never);

describe('sweepOrphanedUploads', () => {
  beforeEach(() => jest.clearAllMocks());

  it('sweeps a stale dir with no matching Redis session', async () => {
    mockReaddir.mockResolvedValueOnce(['orphan-upload-id']);
    mockStat.mockResolvedValueOnce({ mtimeMs: STALE_MTIME_MS });
    mockExists.mockResolvedValueOnce(0);

    await sweep();

    expect(mockExists).toHaveBeenCalledWith('upload:session:orphan-upload-id');
    expect(mockRm).toHaveBeenCalledWith(
      expect.stringContaining('orphan-upload-id'),
      { recursive: true, force: true }
    );
  });

  it('does not sweep a dir whose Redis session still exists', async () => {
    mockReaddir.mockResolvedValueOnce(['active-upload-id']);
    mockStat.mockResolvedValueOnce({ mtimeMs: STALE_MTIME_MS });
    mockExists.mockResolvedValueOnce(1);

    await sweep();

    expect(mockRm).not.toHaveBeenCalled();
  });

  it('does not sweep a dir younger than the staleness margin, even with no session', async () => {
    mockReaddir.mockResolvedValueOnce(['brand-new-upload-id']);
    mockStat.mockResolvedValueOnce({ mtimeMs: FRESH_MTIME_MS });

    await sweep();

    // Never even checks Redis for a dir too fresh to safely sweep
    expect(mockExists).not.toHaveBeenCalled();
    expect(mockRm).not.toHaveBeenCalled();
  });

  it('does nothing (no throw) when the tmp root does not exist yet', async () => {
    mockReaddir.mockRejectedValueOnce(new Error('ENOENT'));

    await expect(sweep()).resolves.toBeUndefined();
    expect(mockRm).not.toHaveBeenCalled();
  });

  it('continues past one failed entry to sweep the rest', async () => {
    mockReaddir.mockResolvedValueOnce(['bad-entry', 'good-entry']);
    mockStat.mockRejectedValueOnce(new Error('permission denied'));
    mockStat.mockResolvedValueOnce({ mtimeMs: STALE_MTIME_MS });
    mockExists.mockResolvedValueOnce(0);

    await sweep();

    expect(fakeLog.warn).toHaveBeenCalledWith(
      expect.objectContaining({ uploadId: 'bad-entry' })
    );
    expect(mockRm).toHaveBeenCalledTimes(1);
    expect(mockRm).toHaveBeenCalledWith(
      expect.stringContaining('good-entry'),
      { recursive: true, force: true }
    );
  });
});
