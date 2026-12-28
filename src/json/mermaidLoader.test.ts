import {describe,expect,it} from 'vitest';
import {loadMermaid} from './mermaidLoader.mjs';
import {generate,parseText,diagramLiteral} from './core.mjs';
describe('fixed modular Mermaid v13 loader',()=>{
  it('shares initialization and validates flowcharts, rejecting malformed and unregistered diagrams',async()=>{
    const first=loadMermaid();expect(loadMermaid()).toBe(first);
    const mermaid=await first;
    await expect(mermaid.parse('flowchart TD\nA[hello]-->B[world]')).resolves.toMatchObject({diagramType:'flowchart-v2'});
    await expect(mermaid.parse('flowchart TD\nA[broken')).rejects.toThrow();
    await expect(mermaid.parse('sequenceDiagram\nA->>B: hello')).rejects.toThrow();
  });
  it('retains reversible literals including entity-like input in generated Markdown and SVG',async()=>{
    const string='日本語 #96; #quot; #35; #amp; #x3c; <svg> & \n \t \u2028';
    expect(JSON.parse(diagramLiteral(string))).toBe(string);
    const mermaid=await loadMermaid();
    for(const direction of ['TD','LR'] as const){
      const g=generate(parseText(JSON.stringify({value:string,number:123})), '', 'mermaid', 'fixture.json', direction);
      await expect(mermaid.parse(g.code!)).resolves.toMatchObject({diagramType:'flowchart-v2'});
      const {svg}=await mermaid.render('test-label-'+direction,g.code!);
      const doc=new DOMParser().parseFromString(svg,'image/svg+xml');
      expect([...doc.querySelectorAll('.node text')].map(x=>x.textContent)).toEqual(g.labels);
      expect(doc.querySelector('foreignObject,script,image')).toBeNull();
      expect(g.markdown).toContain(g.code);
    }
  });
});
