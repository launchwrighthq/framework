/* The bundle stamp that the build preset defines. */
document.querySelector('#app').textContent = `stamp ${import.meta.env.LW_VERSION} ${import.meta.env.LW_RELEASE}`;
