import { describe, expect, it } from 'vitest';
import { familyOf, mermaidIdOf } from './nodeIds';

describe('Mermaid node ids', () => {
  it('maps each supported type\'s rendered id back to the source id, prefix tolerated', () => {
    expect(mermaidIdOf('flowchart', 'flowchart-OrderApi-12')).toBe('OrderApi');
    expect(mermaidIdOf('flowchart', 'atlas-sketch-3-flowchart-A_1-0')).toBe('A_1');
    expect(mermaidIdOf('state', 'state-Paid-4')).toBe('Paid');
    expect(mermaidIdOf('class', 'classId-Order-0')).toBe('Order');
    expect(mermaidIdOf('er', 'entity-CUSTOMER-2')).toBe('CUSTOMER');
    expect(mermaidIdOf('flowchart', 'L-A-B-0')).toBeNull();
    expect(mermaidIdOf('state', 'flowchart-A-0')).toBeNull();
  });

  it('knows the supported diagram types and nothing else', () => {
    expect(familyOf('flowchart-v2')).toBe('flowchart');
    expect(familyOf('stateDiagram')).toBe('state');
    expect(familyOf('classDiagram')).toBe('class');
    expect(familyOf('er')).toBe('er');
    expect(familyOf('sequence')).toBeNull();
    expect(familyOf('gantt')).toBeNull();
  });
});
