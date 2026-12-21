import { useQuery } from '@tanstack/react-query'
import { invoke } from '@tauri-apps/api/core'

export type Disk = { total: number; free: number }
export type Snapshot = {
  version: string; name: string; configured: boolean; defaultRoot: string; root: string | null;
  shared: string | null; username: string | null; autostart: boolean; status: string;
  problem: string | null; addresses: { name: string; ip: string; listening: boolean }[];
  port: number | null; reservedPort: number | null; qrUrl: string | null; disk: Disk | null;
}
export type Request = { id: string; name: string; ip: string; seconds: number }
export type Device = { id: string; name: string; ip?: string; online: boolean; platform: string; connectedAt?: number; lastSeen?: number }
export type Pairing = { code: string; pending: Request[]; devices: Device[] }
export type Space = { id: string; name: string; root: string; readOnly: boolean; available?: boolean }
export type Member = { id: string; name: string; username: string; role: string; status: string; devices: number }
export type Permission = { mountId: string; userId: string; perm: string }
export type PermissionMount = { id: string; name: string; builtin: boolean; readOnly: boolean }
export type Protocols = { davEnabled: boolean; smbEnabled: boolean; httpsEnabled: boolean; smbSupported: boolean; davUrl?: string; smbUrl?: string; httpsUrl?: string; httpsDavUrl?: string; httpsFingerprint?: string; smbMessage?: string }
export type Audit = { username?: string; action: string; target?: string; ip?: string; result: string; ts: number }
export type Upload = { id: string; name: string; status: string; size: number; transferred: number }
export type Backup = { id: string; deviceName: string; config: { target: string; enabled: boolean }; done: number; pending: number; failed: number }

export function useHost<T>(command: string, { poll, args }: { poll?: number; args?: Record<string, unknown> } = {}) {
  return useQuery({ queryKey: ['host', command, args], queryFn: () => invoke<T>(command, args), refetchInterval: poll })
}
export const states: Record<string, string> = { running: '服务运行中', local: '仅本机可访问', paused: '服务已暂停', error: '服务异常' }
export const size = (n: number) => n >= 1e12 ? `${(n / 1e12).toFixed(1)} TB` : n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${(n / 1e3).toFixed(0)} KB` : `${n} B`
export const time = (n: number) => new Date(n).toLocaleString('zh-CN')
export const address = (s: Snapshot) => s.addresses.find(a => a.listening)?.ip
export const code = (s: string) => s.replace(/^(\d{3})(\d{3})$/, '$1 $2')
