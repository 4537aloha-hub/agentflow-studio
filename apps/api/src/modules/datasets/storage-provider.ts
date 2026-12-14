import { constants } from 'node:fs';
import { link, lstat, mkdir, open, realpath, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { ReadStream } from 'node:fs';
import { Inject, Injectable } from '@nestjs/common';
import { API_ENVIRONMENT } from '../../config/environment.js';
import type { ApiEnvironment } from '../../config/environment.js';

export const STORAGE_PROVIDER = Symbol('STORAGE_PROVIDER');

export interface StorageProvider {
  save(key: string, content: Uint8Array): Promise<void>;
  read(key: string): Promise<ReadStream>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  discardPartial(key: string): Promise<void>;
}

export class StorageProviderError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'StorageProviderError';
  }
}

interface KeyState {
  readers: number;
  writers: number;
  deleting: boolean;
  deletePromise?: Promise<void> | undefined;
  readerWaiters: Array<() => void>;
}

const STORAGE_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

@Injectable()
export class LocalStorageProvider implements StorageProvider {
  private rootPromise: Promise<string> | undefined;
  private readonly states = new Map<string, KeyState>();

  constructor(@Inject(API_ENVIRONMENT) private readonly environment: ApiEnvironment) {}

  async save(key: string, content: Uint8Array): Promise<void> {
    const state = this.state(key);
    if (state.deleting)
      throw new StorageProviderError('STORAGE_DELETE_IN_PROGRESS', 'File is being deleted.');
    state.writers += 1;

    try {
      const root = await this.root();
      const target = this.target(root, key);
      const partial = join(root, `.${key}.partial`);
      let handle: Awaited<ReturnType<typeof open>> | undefined;

      try {
        handle = await open(partial, 'wx', 0o600);
        await handle.writeFile(content);
        await handle.sync();
        await handle.close();
        handle = undefined;
        await this.assertAbsent(target);
        await link(partial, target);
        await unlink(partial);
      } catch (error) {
        await handle?.close().catch(() => undefined);
        await this.unlinkOwnedFile(partial).catch(() => undefined);
        if (error instanceof StorageProviderError) throw error;
        if (isFileExists(error))
          throw new StorageProviderError(
            'STORAGE_KEY_EXISTS',
            'Generated storage key already exists.',
          );
        throw new StorageProviderError('STORAGE_WRITE_FAILED', 'Unable to save the local file.');
      }
    } finally {
      state.writers -= 1;
      if (state.readers === 0 && state.writers === 0) {
        for (const resolveWaiter of state.readerWaiters.splice(0)) resolveWaiter();
      }
      this.cleanupState(key, state);
    }
  }

  async read(key: string): Promise<ReadStream> {
    const state = this.state(key);
    if (state.deleting)
      throw new StorageProviderError('STORAGE_DELETE_IN_PROGRESS', 'File is being deleted.');
    state.readers += 1;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      state.readers -= 1;
      if (state.readers === 0) {
        for (const resolveWaiter of state.readerWaiters.splice(0)) resolveWaiter();
      }
      this.cleanupState(key, state);
    };

    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      const root = await this.root();
      const path = this.target(root, key);
      await this.assertRegularFile(path);
      const noFollow = constants.O_NOFOLLOW ?? 0;
      handle = await open(path, constants.O_RDONLY | noFollow);
      const stat = await handle.stat();
      if (!stat.isFile()) {
        await handle.close();
        throw new StorageProviderError(
          'STORAGE_FILE_TYPE_INVALID',
          'Stored object is not a regular file.',
        );
      }
      const stream = handle.createReadStream({ autoClose: true });
      handle = undefined;
      stream.once('close', release);
      stream.once('error', release);
      return stream;
    } catch (error) {
      await handle?.close().catch(() => undefined);
      release();
      if (error instanceof StorageProviderError) throw error;
      if (isMissing(error))
        throw new StorageProviderError('STORAGE_FILE_MISSING', 'Stored object is missing.');
      throw new StorageProviderError('STORAGE_READ_FAILED', 'Unable to read the local file.');
    }
  }

  async delete(key: string): Promise<void> {
    const state = this.state(key);
    if (state.deletePromise) return state.deletePromise;
    state.deleting = true;
    state.deletePromise = this.deleteWhenIdle(key, state);
    try {
      await state.deletePromise;
    } finally {
      state.deleting = false;
      state.deletePromise = undefined;
      this.cleanupState(key, state);
    }
  }

  async exists(key: string): Promise<boolean> {
    const state = this.state(key);
    try {
      if (state.deleting) return false;
      const root = await this.root();
      await this.assertRegularFile(this.target(root, key));
      return true;
    } catch (error) {
      if (error instanceof StorageProviderError && error.code === 'STORAGE_FILE_MISSING')
        return false;
      throw error;
    } finally {
      this.cleanupState(key, state);
    }
  }

  async discardPartial(key: string): Promise<void> {
    const root = await this.root();
    const partial = join(root, `.${this.validateKey(key)}.partial`);
    try {
      await this.assertRegularFile(partial);
      await unlink(partial);
    } catch (error) {
      if (error instanceof StorageProviderError && error.code === 'STORAGE_FILE_MISSING') return;
      throw error;
    }
  }

  private state(key: string): KeyState {
    this.validateKey(key);
    let state = this.states.get(key);
    if (!state) {
      state = { readers: 0, writers: 0, deleting: false, readerWaiters: [] };
      this.states.set(key, state);
    }
    return state;
  }

  private async deleteWhenIdle(key: string, state: KeyState): Promise<void> {
    while (state.readers > 0 || state.writers > 0) {
      await new Promise<void>((resolveWaiter) => state.readerWaiters.push(resolveWaiter));
    }
    const root = await this.root();
    const target = this.target(root, key);
    try {
      await this.assertRegularFile(target);
      await unlink(target);
    } catch (error) {
      if (!(error instanceof StorageProviderError && error.code === 'STORAGE_FILE_MISSING'))
        throw error;
    }
    await this.discardPartial(key);
  }

  private async root(): Promise<string> {
    if (!this.rootPromise) {
      this.rootPromise = (async () => {
        const configured = resolve(this.environment.fileStorageDir);
        await mkdir(configured, { recursive: true, mode: 0o700 });
        const details = await lstat(configured);
        if (details.isSymbolicLink() || !details.isDirectory()) {
          throw new StorageProviderError(
            'STORAGE_ROOT_INVALID',
            'Storage root must be a real directory.',
          );
        }
        const canonical = await realpath(configured);
        if (resolve(canonical) !== configured) {
          throw new StorageProviderError(
            'STORAGE_ROOT_INVALID',
            'Storage root path is not canonical.',
          );
        }
        return canonical;
      })().catch((error: unknown) => {
        this.rootPromise = undefined;
        if (error instanceof StorageProviderError) throw error;
        throw new StorageProviderError('STORAGE_ROOT_UNAVAILABLE', 'Storage root is unavailable.');
      });
    }
    return this.rootPromise;
  }

  private target(root: string, key: string): string {
    return join(root, this.validateKey(key));
  }

  private validateKey(key: string): string {
    if (!STORAGE_KEY_PATTERN.test(key)) {
      throw new StorageProviderError('STORAGE_KEY_INVALID', 'Storage key is invalid.');
    }
    return key;
  }

  private async assertRegularFile(path: string): Promise<void> {
    try {
      const details = await lstat(path);
      if (details.isSymbolicLink() || !details.isFile()) {
        throw new StorageProviderError(
          'STORAGE_FILE_TYPE_INVALID',
          'Stored object is not a regular file.',
        );
      }
      if (resolve(await realpath(path)) !== resolve(path)) {
        throw new StorageProviderError(
          'STORAGE_PATH_INVALID',
          'Stored object path escaped the storage root.',
        );
      }
    } catch (error) {
      if (error instanceof StorageProviderError) throw error;
      if (isMissing(error))
        throw new StorageProviderError('STORAGE_FILE_MISSING', 'Stored object is missing.');
      throw new StorageProviderError(
        'STORAGE_ACCESS_FAILED',
        'Unable to inspect the stored object.',
      );
    }
  }

  private async assertAbsent(path: string): Promise<void> {
    try {
      await lstat(path);
      throw new StorageProviderError('STORAGE_KEY_EXISTS', 'Generated storage key already exists.');
    } catch (error) {
      if (error instanceof StorageProviderError) throw error;
      if (!isMissing(error))
        throw new StorageProviderError(
          'STORAGE_ACCESS_FAILED',
          'Unable to inspect the storage path.',
        );
    }
  }

  private async unlinkOwnedFile(path: string): Promise<void> {
    try {
      const details = await lstat(path);
      if (details.isSymbolicLink() || !details.isFile()) return;
      await unlink(path);
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
  }

  private cleanupState(key: string, state: KeyState): void {
    if (
      state.readers === 0 &&
      state.writers === 0 &&
      !state.deleting &&
      this.states.get(key) === state
    ) {
      this.states.delete(key);
    }
  }
}

function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

function isFileExists(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST';
}
