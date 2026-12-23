

export const seedChatDoorShown = () => {
  localStorage.setItem('dmux.estate', JSON.stringify({
    version: 1,
    chatDoor: 'shown',
    projects: [{
      id: 'dovetail',
      name: 'Dovetail',
      agents: [{ id: 'probe-seat', name: 'probe-seat', workspace: '/tmp/dmux-probe' }],
    }],
  }));
};
