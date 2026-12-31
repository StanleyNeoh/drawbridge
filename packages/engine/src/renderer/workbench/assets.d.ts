declare module "*.pdf" {
  const content: string;
  export default content;
}

declare module "*.md" {
  const content: string;
  export default content;
}

declare module "pdfjs-dist/build/pdf.worker.mjs" {
  const assetPath: string;
  export default assetPath;
}
declare module "*.html?raw" { const page: string; export default page; }
