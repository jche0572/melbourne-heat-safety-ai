// 演示模式：在浏览器里运行与 Python 服务相同的随机森林热感模型（Experiment 5）。
// thermalModel.json 由 ai/thermal_model 的 selected_model.joblib 导出，
// 每棵树保存 feature / threshold / 左右子节点 / 叶子类别概率。
const model = require("./thermalModel.json");

function treeProba(tree, row) {
  let node = 0;
  // 叶子节点的 left 为 -1（与 sklearn 一致）
  while (tree.l[node] !== -1) {
    node = row[tree.f[node]] <= tree.t[node] ? tree.l[node] : tree.r[node];
  }
  return tree.v[node];
}

// 与 predict.py 的 predict_thermal_sensation 返回结构一致
function predictThermalSensation({
  temperature_c,
  relative_humidity,
  wind_speed_10m_ms,
  shortwave_radiation_wm2,
}) {
  const values = {
    temperature_c,
    relative_humidity,
    wind_speed_10m_ms,
    shortwave_radiation_wm2,
  };
  const row = model.features.map((name) => Number(values[name]));
  if (row.some((value) => !Number.isFinite(value))) {
    throw new Error("Missing thermal model input");
  }

  // sklearn RandomForest.predict_proba = 各棵树叶子概率的平均值
  const sums = new Array(model.classes.length).fill(0);
  for (const tree of model.trees) {
    const proba = treeProba(tree, row);
    for (let i = 0; i < sums.length; i += 1) sums[i] += proba[i];
  }
  const probs = sums.map((sum) => sum / model.trees.length);

  let best = 0;
  for (let i = 1; i < probs.length; i += 1) {
    if (probs[i] > probs[best]) best = i;
  }
  const predictedClass = model.classes[best];

  const probabilities = {};
  model.classes.forEach((classValue, index) => {
    probabilities[model.classNames[classValue]] = probs[index];
  });

  return {
    predicted_class: predictedClass,
    predicted_label: model.classNames[predictedClass],
    probabilities,
  };
}

module.exports = { predictThermalSensation };
