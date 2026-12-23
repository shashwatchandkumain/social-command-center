try {
  document.documentElement.dataset.theme = localStorage.getItem('scc-theme') === 'light' ? 'light' : 'dark';
} catch {
  document.documentElement.dataset.theme = 'dark';
}
