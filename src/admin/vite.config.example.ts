import { mergeConfig, type UserConfig } from 'vite';

export default (config: UserConfig) => {
  // Importante: siempre retornar la configuración modificada
  return mergeConfig(config, {
    resolve: {
      alias: {
        '@': '/src',
      },
    },
  });
};
