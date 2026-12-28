import { createAgentClient, executeTallerTool } from "./tallerAiTools";

export const CarteraAgent = createAgentClient("cartera", [
  "get_deudores",
  "get_orden_folio",
  "get_cliente_detalle",
]);

export const AgendaAgent = createAgentClient("agenda", [
  "get_disponibilidad",
  "get_citas",
]);

export const UsuariosAgent = createAgentClient("usuarios", ["get_usuarios"]);

export const FinanzasAgent = createAgentClient("finanzas", [
  "get_ordenes",
  "get_reportes",
]);

export const AGENTS_BY_ID = {
  cartera: CarteraAgent,
  agenda: AgendaAgent,
  usuarios: UsuariosAgent,
  finanzas: FinanzasAgent,
};

export const QUICK_AGENT_ACTIONS = [
  { label: "Deudores", agent: "cartera", tool: "get_deudores" },
  { label: "Usuarios", agent: "usuarios", tool: "get_usuarios" },
  { label: "Disponibilidad", agent: "agenda", tool: "get_disponibilidad" },
  { label: "Citas", agent: "agenda", tool: "get_citas" },
  { label: "Órdenes", agent: "finanzas", tool: "get_ordenes" },
  { label: "Reportes", agent: "finanzas", tool: "get_reportes" },
];

export function runAgentQuery(agentId, toolName, snapshot, args = {}) {
  const agent = AGENTS_BY_ID[agentId];
  if (agent) return agent.callTool(toolName, snapshot, args);
  return executeTallerTool(toolName, snapshot, args);
}