/** Contrato entre el servidor y la interfaz. */

export type TicketStatus = "new" | "open" | "pending" | "hold" | "solved" | "closed";
export type Priority = "low" | "normal" | "high" | "urgent";

export const STATUS_LABEL: Record<TicketStatus, string> = {
  new: "Nuevo",
  open: "Abierto",
  pending: "Pendiente",
  hold: "En espera",
  solved: "Resuelto",
  closed: "Cerrado",
};
export const PRIORITY_LABEL: Record<Priority, string> = { low: "Baja", normal: "Normal", high: "Alta", urgent: "Urgente" };
export const ACTIVE_STATUSES: TicketStatus[] = ["new", "open", "pending", "hold"];

/** Orden en que se muestran las categorías. */
export const STATUS_ORDER: TicketStatus[] = ["new", "open", "pending", "hold", "solved", "closed"];

/** Un estado de la cuenta de Zendesk (por ejemplo "En aprobación"), dentro de una de las categorías fijas. */
export type StatusOption = {
  id: number;
  label: string;
  category: Exclude<TicketStatus, "closed">;
  isDefault: boolean;
  /** Formularios que lo ofrecen, si la cuenta los limita. */
  forms: number[];
};

/** Estados que Zendesk ofrece para un ticket según su formulario. "Nuevo" no se puede elegir. */
export function statusesFor(ticket: Pick<Ticket, "formId"> & Partial<Pick<Ticket, "customStatusId">>, all: StatusOption[]): StatusOption[] {
  const { formId, customStatusId } = ticket;
  // Los predeterminados se ofrecen siempre; los demás, solo en los formularios a los que están ligados (si la cuenta los liga).
  const limited = formId !== null && all.some((s) => s.forms.length > 0);
  return all.filter((s) => s.category !== "new" && (!limited || s.isDefault || s.forms.includes(formId) || s.id === customStatusId));
}

export type AssignGroup = { id: number; name: string };
export type AssignAgent = { id: number; name: string };

export type Ticket = {
  id: number;
  subject: string;
  /** Categoría fija de Zendesk. Lo que se muestra es `statusLabel`. */
  status: TicketStatus;
  customStatusId: number | null;
  statusLabel: string;
  formId: number | null;
  priority: Priority | null;
  type: string | null;
  requester: string;
  assignee: string | null;
  assigneeId: number | null;
  group: string | null;
  groupId: number | null;
  organization: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  dueAt: string | null;
  /** Próximo vencimiento de SLA que sigue corriendo. */
  slaAt: string | null;
  slaMetric: string | null;
  solvedAt: string | null;
  /** Minutos hasta la primera respuesta pública, según Zendesk. */
  firstReplyMin: number | null;
  url: string;
};

/**
 * Un período seguido en un grupo de la persona, sin resolver. `to` nulo: sigue ahí. `end` dice cómo terminó: "movido" es
 * a otro grupo de la misma persona. `next`: a qué grupo pasó. `mine`: la persona lo tenía asignado o hizo ese cambio.
 */
export type Stay = { groupId: number; from: string; to: string | null; end?: "resuelto" | "devuelto" | "movido"; next?: number | null; mine?: boolean };
/** Períodos de cada ticket, del más antiguo al último. Nulo: Zendesk no dejó leer su historial. */
export type Managed = Record<number, Stay[] | null>;

export type TicketComment = {
  id: number;
  author: string;
  authorId: number | null;
  role: "yo" | "agente" | "solicitante" | "bot";
  public: boolean;
  body: string;
  createdAt: string;
  attachments: TicketFile[];
  /** Identificador del mensaje cuando llegó por el chat o la mensajería (WhatsApp, web…). Esos no son comentarios y su `id` es 0. */
  chat?: string;
};

/** `url` abre el archivo en Zendesk con el navegador; las imágenes además se ven dentro de TikZen. */
export type TicketFile = { id: number | string; name: string; size: number; image: boolean; url: string | null };

/** Un cambio del ticket que no es un comentario: estado, grupo, responsable, prioridad o asunto. */
export type TicketEvent = { id: number; at: string; author: string; changes: { what: string; from: string | null; to: string }[] };

/** `comments` junta comentarios y mensajes de chat. `chatError`: Zendesk no dejó leer el chat y no se sabe si falta algo. */
export type TicketDetail = { ticket: Ticket; comments: TicketComment[]; truncated: boolean; chatError?: string };

export type TicketChanges = {
  comment?: { body: string; public: boolean };
  status?: Exclude<TicketStatus, "new" | "closed">;
  /** Estado propio de la cuenta. Si va, reemplaza a `status`. */
  customStatusId?: number;
  addTags?: string[];
  removeTags?: string[];
  assignToMe?: boolean;
  /** Pasar el ticket a un grupo y, si se elige, a una persona de ese grupo. Los nombres los pone el servidor. */
  assign?: { groupId: number; userId: number | null; group?: string; user?: string | null };
};

export type LogEntry = {
  id: number;
  ticketId: number;
  sprint: string;
  fechaGestion: string;
  fechaInicio: string;
  fechaFin: string;
  responsable: string;
  requerimiento: string;
  area: string;
  observacion: string;
  estado: string;
};
export type LogInput = Omit<LogEntry, "id">;

/** Lo que se va a importar en la bitácora, para revisarlo antes de guardar. */
export type ImportPreview = {
  id: string;
  source: string;
  sheet: string;
  /** Pestañas con las columnas de la bitácora. */
  sheets: string[];
  total: number;
  same: number;
  add: number;
  sample: LogInput[];
  change: { ticketId: number; fechaGestion: string; fields: { label: string; before: string; after: string }[] }[];
  /** Filas que no se importan (omitida) o que se importan con una observación. */
  problems: { row: number; text: string; skipped: boolean }[];
};
/** Registro sugerido a partir de lo que la persona hizo en Zendesk. No se guarda hasta que lo apruebe. */
export type FeedDraft = {
  entry: LogInput;
  subject: string;
  url: string;
  /** Estado en Zendesk al final de ese día. */
  zendeskStatus: string | null;
  /** El ticket ya estaba en la bitácora: se conserva su requerimiento. */
  known: boolean;
  /** Registro de ese mismo día que quedó atrás: después el ticket se resolvió o se devolvió. Se actualiza, no se crea otro. */
  replaces: LogEntry | null;
};
/** Registro listo para un ticket, con lo que dicen Zendesk y la bitácora. */
export type TicketLog = {
  entry: LogInput;
  /** Registro que ya existe y se actualiza, como está hoy. Nulo: es uno nuevo. */
  replaces: LogEntry | null;
  /** Si es nuevo, el último que ya tenía el ticket, por si la persona prefiere actualizar ese. */
  last: { entry: LogEntry; value: LogInput } | null;
  zendeskStatus: string | null;
};
export type FeedResult = { since: string; drafts: FeedDraft[]; checked: number; /** Tickets cuyo historial Zendesk no dejó leer. */ unread: number; truncated: boolean; states: string[] };
/** Lo que queda por anotar al terminar el día. Nada se guarda hasta que la persona lo aprueba. */
export type DayClose = {
  day: string;
  /** Registros de hoy que ya están. */
  done: LogEntry[];
  /** Se trabajaron hoy y faltan, o quedaron atrás en la bitácora. */
  drafts: FeedDraft[];
  /** Registrados hoy "en curso" que terminan el día sin resolver. */
  open: FeedDraft[];
  /** Asignados a la persona, sin registro ni gestión hoy. */
  idle: FeedDraft[];
  unread: number;
  truncated: boolean;
  states: string[];
};
/** Otra persona que tiene abierto el ticket en Zendesk. "abierto": Zendesk no dice qué está haciendo. */
export type Viewer = { id: number; name: string; mode: "editando" | "viendo" | "ausente" | "abierto" };
/** `confirmed`: el canal ya mostró a alguien alguna vez, así que una lista vacía es de fiar. */
export type Viewers = { state: "sin-activar" | "activando" | "listo" | "fallo"; message: string | null; people: Viewer[]; confirmed: boolean };
/** Recordatorio de un ticket. Es de este equipo: Zendesk no lo conoce. */
export type Reminder = { ticketId: number; at: string; note: string; /** Ya se avisó y espera que la persona lo atienda. */ due: boolean; /** Nulo si el ticket ya no está en la copia local. */ subject: string | null };
/** Copia de la bitácora en este equipo. "antes": la que se hace justo antes de importar o restaurar. */
export type LogBackup = { name: string; kind: "diaria" | "antes"; savedAt: string; count: number };
export type BackupState = { list: LogBackup[]; folder: string; error: string | null };
/** Diferencia entre la bitácora y la hoja conectada. */
export type SheetGap = {
  url: string;
  sheet: string;
  /** `old`: de una fecha anterior a la última de la hoja. */
  missing: (LogEntry & { old: boolean })[];
  /** Están en ambos lados con datos distintos: TikZen no los toca. */
  different: number;
  /** Qué dice cada uno: `before` la hoja, `after` TikZen. */
  changes: { ticketId: number; fechaGestion: string; fields: { label: string; before: string; after: string }[] }[];
  /** Ya se conoce el enlace directo a esa pestaña. */
  direct: boolean;
  /** Registros que estaban en la hoja en la lectura anterior y ya no están iguales. */
  altered: { ticketId: number; fechaGestion: string }[];
  problems: { row: number; text: string }[];
};
export type SheetRows = {
  text: string;
  cell: string;
  count: number;
  /** Dirección que abre la hoja en esa celda, si se conoce la pestaña y la celda existe. */
  url: string;
  /** Última fila que existe en la hoja, si no alcanza para lo que se va a pegar. */
  shortOf: number | null;
};

/** La hoja de Google conectada por enlace. */
export type LinkedSheet = { url: string; sheet: string | null; readAt: string | null; /** Se abre con la cuenta de la persona. */ window: boolean };

export type ProposalKind = "ticket" | "bitacora";
export type ProposalStatus = "pendiente" | "aplicando" | "aplicada" | "rechazada" | "fallida" | "incierta";
export type ProposalSource = "yo" | "asistente" | "mcp";
export type PreviewLine = { label: string; before: string | null; after: string; tone?: "aviso" };

export type Proposal = {
  id: number;
  kind: ProposalKind;
  ticketId: number;
  subject: string;
  title: string;
  reason: string;
  source: ProposalSource;
  conversationId: number | null;
  status: ProposalStatus;
  changes: TicketChanges | LogInput;
  preview: PreviewLine[];
  /** Huella de lo que se muestra: aprobar exige devolverla, así solo se aplica lo que se vio. */
  hash: string;
  result: string | null;
  createdAt: string;
  decidedAt: string | null;
};

export type NoticeKind = "nuevo" | "comentario" | "estado" | "reasignado" | "sla" | "quieto" | "gestion" | "recordatorio" | "sesion" | "aprobacion" | "sistema";
export type Notice = {
  id: number;
  kind: NoticeKind;
  level: "info" | "aviso" | "critico";
  title: string;
  body: string;
  ticketId: number | null;
  createdAt: string;
  read: boolean;
};

export type AuditEntry = { id: number; at: string; actor: ProposalSource | "sistema"; action: string; detail: string; ticketId: number | null };

/** Tickets pedidos en el momento para una pestaña, sin cambiar los que se siguen. */
export type TicketScope = { list: Ticket[]; /** Zendesk entrega como máximo 1.000 activos. */ truncated: boolean; noGroups: boolean; /** Seguidos que Zendesk ya no entrega: borrados o sin permiso. */ missing?: number[] };

export type ZendeskStatus = {
  baseUrl: string;
  state: "sin-conectar" | "conectado" | "vencida" | "error";
  method: "ventana" | "pegado" | "oauth" | null;
  user: { id: number; name: string; email: string; role: string } | null;
  message: string | null;
  connectedAt: string | null;
  login: { running: boolean; message: string | null };
  statuses: StatusOption[];
};

export type DriveStatus = {
  configured: boolean;
  state: "sin-conectar" | "conectado" | "vencida";
  account: { name: string; email: string } | null;
  login: { running: boolean; url: string | null; message: string | null };
};
export type DriveFile = { id: string; name: string; mimeType: string; modifiedAt: string; owner: string | null; url: string | null; readable: boolean };

export type SyncStatus = { running: boolean; lastOkAt: string | null; error: string | null; everyMinutes: number };

export type Settings = {
  /** "siempre": la IA pide permiso también para leer. "lecturas": lee sola; los cambios siempre se aprueban. */
  permission: "siempre" | "lecturas";
  /** Oculta correos, teléfonos y documentos antes de enviar texto a la IA. */
  redact: boolean;
  scope: "mios" | "grupos" | "vista";
  viewId: number | null;
  everyMinutes: number;
  slaMinutes: number;
  staleDays: number;
  /** Días hábiles en gestión desde los que se avisa. 0: no avisar. */
  managedDays: number;
  sprint: string;
  area: string;
};

export type ProviderInfo = {
  id: string;
  name: string;
  hint: string;
  keyUrl: string | null;
  needsKey: boolean;
  needsUrl: boolean;
  local: boolean;
  baseUrl: string | null;
  model: string | null;
  hasKey: boolean;
  ready: boolean;
};
export type AiState = { active: string | null; providers: ProviderInfo[] };

export type ChatPart =
  | { type: "text"; text: string }
  | { type: "tool"; callId: string; name: string; label: string; detail: string; state: "permiso" | "listo" | "negado" | "error"; note: string | null; proposalId: number | null };
export type ChatMessage = { id: number; role: "user" | "assistant"; parts: ChatPart[] };
export type Conversation = { id: number; title: string; updatedAt: string };
export type ChatView = { id: number; title: string; messages: ChatMessage[]; pending: string[]; readGrant: boolean; running: boolean };

/** Eventos del chat, uno por línea (NDJSON). */
export type ChatEvent = { t: "text"; d: string } | { t: "status"; d: string } | { t: "view"; d: ChatView } | { t: "error"; d: string };

export type AppState = {
  version: string;
  demo: boolean;
  zendesk: ZendeskStatus;
  drive: DriveStatus;
  sync: SyncStatus;
  settings: Settings;
  ai: { provider: string; model: string } | null;
  counts: { pendingProposals: number; unreadNotices: number };
};

export type Dashboard = {
  active: number;
  byStatus: { status: TicketStatus; label: string; count: number }[];
  byAge: { label: string; count: number }[];
  slaAtRisk: number;
  slaBreached: number;
  stale: number;
  solved7d: number;
  attention: { ticket: Ticket; reasons: string[] }[];
};
