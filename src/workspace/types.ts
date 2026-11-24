export interface WorkspaceEntry {
  path: string
  size: number
  directory: boolean
}

export interface WorkspaceWriteResult {
  path: string
  bytes: number
}

/** Small filesystem contract shared by Node, memory and edge runtimes. */
export interface Workspace {
  read(path: string): Promise<string>
  write(path: string, content: string): Promise<WorkspaceWriteResult>
  edit(path: string, oldText: string, newText: string, replaceAll?: boolean): Promise<WorkspaceWriteResult>
  list(path?: string): Promise<WorkspaceEntry[]>
  remove(path: string): Promise<void>
  exists(path: string): Promise<boolean>
}
