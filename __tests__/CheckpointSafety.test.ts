import {describe,it,expect} from 'vitest';
import {mkdtempSync,readFileSync,rmSync,symlinkSync,linkSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {ModelManager} from '../server/ai/neural/ModelManager';
describe('checkpoint safety',()=>{
  it('loads the preserved baseline and atomically creates only explicit new compatible checkpoints',()=>{
    const canonical=resolve('server/ai/models/bund_rung_brain.json'),before=readFileSync(canonical);
    // Windows hard links must share the checkpoint's volume; hosted runners put
    // the checkout and OS temp directory on different drives.
    const model=ModelManager.loadModel(canonical),directory=mkdtempSync(join(dirname(canonical),'.checkpoint-test-'));
    try{
      expect(()=>ModelManager.saveModel(model)).toThrow();expect(()=>ModelManager.saveModel(model,canonical)).toThrow();
      const output=join(directory,'candidate.json');ModelManager.saveModel(model,output);
      expect(ModelManager.loadModel(output).forward(new Float32Array(245))).toEqual(model.forward(new Float32Array(245)));
      expect(()=>ModelManager.saveModel(model,output)).toThrow();
      const link=join(directory,'alias.json');
      // File hard links exercise alias protection without Windows developer privileges;
      // Linux CI additionally exercises actual file symlinks here.
      if(process.platform==='win32')linkSync(canonical,link);else symlinkSync(canonical,link);
      expect(()=>ModelManager.saveModel(model,link)).toThrow();
      expect(readFileSync(canonical)).toEqual(before);
    }finally{rmSync(directory,{recursive:true,force:true});}
  // Durable checkpoint I/O and alias checks can trigger slow filesystem scans on Windows.
  },60000);
});
