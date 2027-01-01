import { App } from 'koishi'
import { expect, use } from 'chai'
import mock from '@koishijs/plugin-mock'
import memory from '@minatojs/driver-memory'
import shape from 'chai-shape'
import promise from 'chai-as-promised'

use(shape)
use(promise)

const app = new App()

app.plugin(mock)
app.plugin(memory)

before(() => app.start())
after(() => app.stop())

describe('Database API', () => {
  describe('User Operations', () => {
    it('db.setUser() on non-existing user', async () => {
      await expect(app.database.setUser('mock', 'A', { authority: 1 })).to.be.rejected
      await expect(app.database.getUser('mock', 'A')).eventually.not.to.be.ok
    })

    it('db.createUser() on non-existing user', async () => {
      await app.database.createUser('mock', 'A', { authority: 1 })
      await expect(app.database.getUser('mock', 'A')).eventually.to.have.shape({ authority: 1 })
    })

    it('db.setUser() on existing user', async () => {
      await app.database.setUser('mock', 'A', { authority: 2 })
      await expect(app.database.getUser('mock', 'A')).eventually.to.have.shape({ authority: 2 })
    })

    it('db.createUser() handles concurrent creation', async () => {
      const users = await app.database.get('user', {})
      const [user1, user2] = await Promise.all([
        app.database.createUser('mock', 'concurrent', { authority: 1 }),
        app.database.createUser('mock', 'concurrent', { authority: 2 }),
      ])
      expect(user1.id).to.equal(user2.id)
      expect(user1.authority).to.equal(1)
      await expect(app.database.get('binding', { platform: 'mock', pid: 'concurrent' })).eventually.to.have.length(1)
      await expect(app.database.get('user', {})).eventually.to.have.length(users.length + 1)
    })

    it('db.createUser() recovers when binding is created concurrently', async () => {
      const db = app.database as any
      const users = await db.get('user', {})
      const hasOwnCreate = Object.prototype.hasOwnProperty.call(db, 'create')
      const originalCreate = db.create
      let conflict = true
      db.create = async (table: string, data: any) => {
        if (conflict && table === 'binding' && data.pid === 'external') {
          conflict = false
          const rival = await originalCreate.call(db, 'user', { authority: 3 })
          await originalCreate.call(db, 'binding', { aid: rival.id, bid: rival.id, pid: data.pid, platform: data.platform })
          throw new Error('duplicate binding')
        }
        return originalCreate.call(db, table, data)
      }
      try {
        const user = await db.createUser('mock', 'external', { authority: 1 })
        expect(user.authority).to.equal(3)
        const bindings = await db.get('binding', { platform: 'mock', pid: 'external' })
        expect(bindings).to.have.length(1)
        expect(bindings[0].aid).to.equal(user.id)
        const after = await db.get('user', {})
        expect(after).to.have.length(users.length + 1)
      } finally {
        if (hasOwnCreate) db.create = originalCreate
        else delete db.create
      }
    })

    it('db.createUser() rethrows when binding creation fails', async () => {
      const db = app.database as any
      const users = await db.get('user', {})
      const hasOwnCreate = Object.prototype.hasOwnProperty.call(db, 'create')
      const originalCreate = db.create
      db.create = async (table: string, data: any) => {
        if (table === 'binding' && data.pid === 'broken') throw new Error('disk full')
        return originalCreate.call(db, table, data)
      }
      try {
        await expect(db.createUser('mock', 'broken', { authority: 1 })).to.be.rejectedWith('disk full')
        expect(await db.get('user', {})).to.have.length(users.length)
        expect(await db.get('binding', { platform: 'mock', pid: 'broken' })).to.have.length(0)
      } finally {
        if (hasOwnCreate) db.create = originalCreate
        else delete db.create
      }
    })
  })

  describe('Channel Operations', () => {
    it('db.setChannel() on non-existing channel', async () => {
      await app.database.setChannel('mock', 'A', { assignee: '123' })
      await expect(app.database.getChannel('mock', 'A')).eventually.not.to.be.ok
    })

    it('db.createChannel() on non-existing channel', async () => {
      await app.database.createChannel('mock', 'A', { assignee: '123' })
      await expect(app.database.getChannel('mock', 'A')).eventually.to.have.shape({ assignee: '123' })
    })

    it('db.setChannel() on existing channel', async () => {
      await app.database.setChannel('mock', 'A', { assignee: '321' })
      await expect(app.database.getChannel('mock', 'A')).eventually.to.have.shape({ assignee: '321' })
    })

    it('db.getAssignedChannels()', async () => {
      await app.database.createChannel('mock', 'B', { assignee: app.bots[0].selfId })
      await app.database.createChannel('mock', 'C', { assignee: app.bots[0].selfId })
      await expect(app.database.getAssignedChannels(null)).eventually.to.have.length(2)
      await expect(app.database.getAssignedChannels(null, { mock: ['321'] })).eventually.to.have.length(1)
    })

    it('db.getChannel() with multiple ids', async () => {
      await expect(app.database.getChannel('mock', ['A'])).eventually.to.have.length(1)
      await app.database.remove('channel', { id: 'A' })
      await expect(app.database.getChannel('mock', ['A'])).eventually.to.deep.equal([])
    })
  })
})
