module.exports = ({ config }) => {
  const googleMapsApiKey = process.env.GOOGLE_MAPS_API_KEY;

  // 部署到子路径（如 GitHub Pages 的 /melbourne-heat-safety-ai）时设置 EXPO_BASE_URL
  const baseUrl = process.env.EXPO_BASE_URL;

  return {
    ...config,
    ...(baseUrl
      ? { experiments: { ...config.experiments, baseUrl } }
      : {}),
    android: {
      ...config.android,
      config: {
        ...config.android?.config,
        ...(googleMapsApiKey
          ? {
              googleMaps: {
                apiKey: googleMapsApiKey,
              },
            }
          : {}),
      },
    },
  };
};
