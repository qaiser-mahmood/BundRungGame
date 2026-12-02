import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {spawnSync} from 'node:child_process';

const local=resolve('.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
const executable=process.env.BUNDRUNG_PYTHON || (existsSync(local)?local:'python');
const probe=spawnSync(executable,['-c','import sys; import numpy; print(sys.version_info[:2])'],{encoding:'utf8'});
if(probe.status!==0){
 console.error('V3 training needs NumPy in Python 3.12. Create .venv and install scripts/requirements-v3.txt, or set BUNDRUNG_PYTHON to that interpreter.');
 process.exit(1);
}
const result=spawnSync(executable,process.argv.slice(2),{stdio:'inherit',env:process.env});
if(result.error)console.error(result.error.message);
process.exit(result.status??1);
