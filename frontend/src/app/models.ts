export interface Module {
  id: number;
  name: string;
  description: string;
  icon: string;
  color: string;
  position: number;
  archived: boolean;
  created_at: string;
  open_count: number;
  done_count: number;
}

export interface ChecklistItem {
  text: string;
  done: boolean;
}

export interface Task {
  id: number;
  module_id: number;
  title: string;
  notes: string;
  due_date: string | null;
  done: boolean;
  done_at: string | null;
  position: number;
  checklist: ChecklistItem[];
  pinned: boolean;
  created_at: string;
  updated_at: string;
  module_name: string;
  module_icon: string;
}

export type TaskPatch = Partial<Pick<Task, 'title' | 'notes' | 'due_date' | 'module_id' | 'done' | 'pinned' | 'checklist'>>;
export type ModulePatch = Partial<Pick<Module, 'name' | 'description' | 'icon' | 'color' | 'archived' | 'position'>>;

/** Pièce jointe d'une tâche (#27). */
export interface Attachment {
  id: number;
  task_id: number;
  filename: string;
  mime: string;
  size: number;
  created_at: string;
}
