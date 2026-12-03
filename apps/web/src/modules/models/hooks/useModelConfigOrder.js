import { useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useDshDisplayPreferences } from '../../../ui/state/DisplayPreferencesContext.jsx';
import { applySidebarOrder } from '../../../ui/state/sidebarOrder.js';
import { configProviderMeta } from '../model/modelProviderCatalog.js';

const emptySnapshot = { ui: {}, writable: false };
const getEmptySnapshot = () => emptySnapshot;
const subscribeEmpty = () => () => {};

export function useModelConfigOrder(configs) {
  const preferences = useDshDisplayPreferences();
  const getSnapshot = preferences?.getSnapshot || getEmptySnapshot;
  const snapshot = useSyncExternalStore(preferences?.subscribe || subscribeEmpty, getSnapshot, getSnapshot);
  const order = snapshot.ui?.model_config_order;
  const orderedConfigs = useMemo(() => applySidebarOrder(configs, order), [configs, order]);
  const latestConfigs = useRef(configs);
  latestConfigs.current = configs;
  const pending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  async function reorder(source, target) {
    if (!preferences || pending.current || source === target || !preferences.getSnapshot().writable) return;
    pending.current = true;
    setSaving(true);
    setError(null);
    try {
      await preferences.updateUi(ui => {
        const ordered = applySidebarOrder(latestConfigs.current, ui.model_config_order);
        const from = ordered.find(config => config.id === source);
        if (!from) return ui;
        const section = configProviderMeta(from).section;
        const inSection = config => configProviderMeta(config).section === section;
        const siblings = ordered.filter(inSection).map(config => config.id);
        const targetIndex = siblings.indexOf(target);
        if (targetIndex < 0) return ui;
        siblings.splice(siblings.indexOf(source), 1);
        siblings.splice(targetIndex, 0, source);
        let index = 0;
        return { ...ui, model_config_order: ordered.map(config => inSection(config) ? siblings[index++] : config.id) };
      });
    } catch (error) {
      setError(error);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return { orderedConfigs, reorder: snapshot.writable && !saving ? reorder : undefined, error };
}
