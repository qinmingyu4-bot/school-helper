"use strict";

// The provider validates shape. Option completeness and arithmetic are still
// checked independently by the renderer.
const object = properties => ({
  type: "object", properties, required: Object.keys(properties), additionalProperties: false
});
const array = items => ({ type: "array", items });
const quantity = { type: ["string", "number", "null"] };
function responseSchema(review, blind) {
  const table = object({
    limits: array(object({ operator: { type: "string", enum: ["<","<=",">",">="] }, threshold: { type: "number" } })),
    rows: array(object({ option: { type: "string" }, values: array(quantity) })),
    answers: array(quantity)
  });
  if (blind) {
    table.properties.metrics = array({type:"string"});
    table.properties.facts = array({type:"string"});
    table.required.push("metrics","facts");
  }
  const schema = review ? object({ accept: {type:"boolean"}, replacement: {anyOf:[table,{type:"null"}]} }) : table;
  return { type:"json_schema", json_schema:{ name:review ? "comparison_review" : "comparison_table", strict:true, schema } };
}
module.exports = responseSchema;
