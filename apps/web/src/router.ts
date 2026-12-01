import { createRouter, createWebHistory } from 'vue-router';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', redirect: '/experiments' },
    { path: '/experiments', component: () => import('./views/ExperimentsView.vue') },
    { path: '/experiments/new', component: () => import('./views/NewExperimentView.vue') },
    { path: '/experiments/:id', component: () => import('./views/ExperimentView.vue'), props: true },
    { path: '/runs/:id', component: () => import('./views/RunView.vue'), props: true },
    { path: '/suites', component: () => import('./views/SuitesView.vue') },
    { path: '/suites/:id', component: () => import('./views/SuitesView.vue'), props: true },
    { path: '/configs', component: () => import('./views/ConfigsView.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/experiments' },
  ],
  scrollBehavior: () => ({ top: 0 }),
});
