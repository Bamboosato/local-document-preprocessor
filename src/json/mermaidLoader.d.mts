export function loadMermaid():Promise<{
  parse(code:string):Promise<unknown>;
  render(id:string,code:string):Promise<{svg:string}>;
}>;
