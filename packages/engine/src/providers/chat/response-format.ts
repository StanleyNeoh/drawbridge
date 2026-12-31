import { z } from "zod";
import { isGpt41 } from "../../shared/model-catalog";
import { researchTools } from "../../research/prompts/research-reply";
import { structuredSchema } from "../../shared/research-response";
import type { ChatProviderRequest } from "../../shared/provider-contracts";

const supported = new Set(["type", "properties", "required", "additionalProperties", "anyOf", "items", "enum",
  "minItems", "maxItems", "minimum", "exclusiveMinimum", "maximum", "pattern", "minLength"]);

export function responseFormat(model: string, request: ChatProviderRequest) {
  const fallback = { type: "json_object" };
  if (!isGpt41(model)) return fallback;
  const tools = researchTools(request);
  let compatible = true;
  const schema = z.toJSONSchema(structuredSchema(tools), {
    override({ jsonSchema: node, zodSchema }) {
      if (!tools.length && zodSchema instanceof z.ZodNever) {
        // An empty array still needs a supported item type. Its length is constrained below.
        delete node.not;
        node.type = "string";
      }
      if (node.const !== undefined) {
        node.enum = [node.const];
        delete node.const;
      }
      if (node.properties) {
        const keys = Object.keys(node.properties);
        const optional = keys.filter(key => !node.required?.includes(key));
        if (optional.length === 1 && optional[0] === "range") {
          // Inline edits permit an omitted range, but never a null range.
          const { range, ...rest } = node.properties;
          const full = { ...node, properties: { range, ...rest }, required: ["range", ...Object.keys(rest)] };
          const short = { ...node, properties: rest };
          for (const key of Object.keys(node)) delete node[key];
          node.anyOf = [full, short];
        } else if (optional.length || node.additionalProperties !== false) compatible = false;
      }
      if (Object.keys(node).some(key => !supported.has(key))) compatible = false;
    },
  });
  delete schema.$schema;
  if (!tools.length) schema.properties!.toolCalls = { type: "array", maxItems: 0, items: { type: "string" } };
  return compatible ? { type: "json_schema", json_schema: { name: "research_reply", strict: true, schema } } : fallback;
}
