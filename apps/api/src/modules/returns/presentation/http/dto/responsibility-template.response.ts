export interface ResponsibilityTemplateResponse {
  type: string;
  name: string;
  version: number;
  documentUrl: string | null;
  documentFormat: string | null;
  content: string;
}

export interface ResponsibilityTemplateSnapshot {
  type: string;
  name: string;
  version: number | null;
  documentUrl: string | null;
  documentFormat: string | null;
  content: string;
}

export function toResponsibilityTemplateResponse(
  snapshot: ResponsibilityTemplateSnapshot,
): ResponsibilityTemplateResponse {
  return {
    type: snapshot.type,
    name: snapshot.name,
    version: snapshot.version ?? 1,
    documentUrl: snapshot.documentUrl ?? null,
    documentFormat: snapshot.documentFormat ?? null,
    content: snapshot.content ?? '',
  };
}
