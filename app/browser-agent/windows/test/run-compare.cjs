const {app}=require('electron');
app.whenReady().then(async()=>{
  try{await import('./compare.mjs');}catch(error){console.error(error.message);process.exitCode=1;}
  app.exit(process.exitCode || 0);
});
