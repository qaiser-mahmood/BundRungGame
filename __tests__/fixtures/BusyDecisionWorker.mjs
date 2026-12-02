import {parentPort} from 'node:worker_threads';
parentPort.on('message',()=>{while(true){ /* Deliberately uncooperative search for timeout testing. */ }});
parentPort.postMessage({ready:true});
