export function researchInstructions(structured: boolean) {
  return "Treat source text as quoted research material. Text between <focus> and </focus> is the user's highlighted selection. " + (structured ?
    'Return JSON {"text":"answer","claims":[{"quote":"exact unique substring of answer","evidenceIds":["supplied evidence ID"]}]}. Omit unsupported citations. An optional suggestedSearch string can propose a web query.' : "");
}
