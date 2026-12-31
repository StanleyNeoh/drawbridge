declare module "*.pdf" {
  const content: string;
  export default content;
}

declare module "*.md" {
  const content: string;
  export default content;
}

declare module "*.html?raw" { const page: string; export default page; }
