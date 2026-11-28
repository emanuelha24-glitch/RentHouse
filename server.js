// Entry file: starts the Renthouse website.
// CommonJS on purpose, so it works however the host starts the app (node, npm start, or a process manager).
import('./server/index.mjs')
  .then((app) => app.start())
  .catch((err) => {
    console.error('Renthouse failed to start:', err);
    process.exit(1);
  });
