import { loadAndValidateAllConfigs } from './loader.js';
try { const configs = loadAndValidateAllConfigs(); console.log(`Validated ${Object.keys(configs).length} YAML configs and cross-references.`); } catch (error) { console.error((error as Error).message); process.exitCode = 1; }
