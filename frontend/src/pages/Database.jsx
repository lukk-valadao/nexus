import { useEffect, useState } from 'react';
import { 
  Database as DbIcon, 
  Table as TableIcon, 
  Plus, 
  Edit2, 
  Trash2, 
  RefreshCw, 
  ChevronLeft, 
  ChevronRight, 
  Search, 
  AlertCircle, 
  CheckCircle2, 
  X,
  Settings as SettingsIcon,
  SearchCode,
  ArrowRight
} from 'lucide-react';
import { API_URL, fetchWithAuth } from '../api';
import { useAuth } from '../auth/AuthContext';
import { isSuperAdmin } from '../auth/roles';
import AlertModal from '../components/AlertModal';
import { Lock } from 'lucide-react';

export default function Database() {
  const [tables, setTables] = useState([]);
  const [selectedTable, setSelectedTable] = useState('');
  const [columns, setColumns] = useState([]);
  const [primaryKeys, setPrimaryKeys] = useState([]);
  const [data, setData] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 0 });
  const [loading, setLoading] = useState(false);
  // Access control state
  const { user: currentUser } = useAuth();
  const userIsSuperAdmin = isSuperAdmin(currentUser);
  const [showAccessModal, setShowAccessModal] = useState(!userIsSuperAdmin);
  const [showWarningModal, setShowWarningModal] = useState(userIsSuperAdmin);

  const handleToggleBoolean = async (row, column, currentVal) => {
    try {
      const pkCol = primaryKeys[0];
      if (!pkCol) return;
      
      const res = await fetchWithAuth(`${API_URL}/api/db/tables/${selectedTable}/rows/${pkCol}/${row[pkCol]}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...row, [column]: !currentVal })
      });

      if (res.ok) {
        fetchData();
      }
    } catch (err) {
      console.error('Erro ao alternar booleano:', err);
    }
  };
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  
  const [currentRow, setCurrentRow] = useState({});
  const [formData, setFormData] = useState({});
  const [status, setStatus] = useState({ type: '', message: '' });

  // Fetch tables on mount
  useEffect(() => {
    fetchTables();
    // Show warning modal only once when superadmin opens the page
    if (userIsSuperAdmin) setShowWarningModal(true);
  }, [userIsSuperAdmin]);

  // Fetch table data when selectedTable or page changes
  useEffect(() => {
    if (selectedTable) {
      fetchSchema();
      fetchRows(1);
    }
  }, [selectedTable]);

  const fetchTables = async () => {
    try {
      const res = await fetchWithAuth(`${API_URL}/api/db/tables`);
      const list = await res.json();
      setTables(list);
      if (list.length > 0 && !selectedTable) {
        setSelectedTable(list[0]);
      }
    } catch (err) {
      showStatus('error', 'Falha ao buscar tabelas.');
    }
  };

  const fetchSchema = async () => {
    try {
      const res = await fetchWithAuth(`${API_URL}/api/db/tables/${selectedTable}/columns`);
      if (res.ok) {
        const data = await res.json();
        const cols = data.columns || [];
        
        // Prioritizar colunas chave para facilitar visualização
        const priorityCols = ['name', 'nome', 'show_in_bot', 'active', 'ativo'];
        const sortedCols = [...cols].sort((a, b) => {
          const aIndex = priorityCols.indexOf(a.column_name);
          const bIndex = priorityCols.indexOf(b.column_name);
          
          if (aIndex !== -1 && bIndex !== -1) return aIndex - bIndex;
          if (aIndex !== -1) return -1;
          if (bIndex !== -1) return 1;
          return 0;
        });

        setColumns(sortedCols);
        setPrimaryKeys(data.primaryKeys || []);
      }
    } catch (err) {
      showStatus('error', 'Falha ao buscar esquema da tabela.');
    }
  };

  const fetchRows = async (page = 1) => {
    setLoading(true);
    try {
      const res = await fetchWithAuth(`${API_URL}/api/db/tables/${selectedTable}/rows?page=${page}&limit=20`);
      const result = await res.json();
      setData(result.data);
      setPagination(result.pagination);
    } catch (err) {
      showStatus('error', 'Falha ao buscar dados da tabela.');
    } finally {
      setLoading(false);
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    try {
      const res = await fetchWithAuth(`${API_URL}/api/db/tables/${selectedTable}/rows`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData)
      });
      if (res.ok) {
        showStatus('success', 'Registro criado com sucesso!');
        setIsAddModalOpen(false);
        fetchRows(pagination.page);
      } else {
        const error = await res.json();
        showStatus('error', error.error || 'Erro ao criar registro');
      }
    } catch (err) {
      showStatus('error', 'Erro na requisição.');
    }
  };

  const handleUpdate = async (e) => {
    e.preventDefault();
    const pk = primaryKeys[0] || 'id'; // Default to 'id' if no PK found
    const pkVal = currentRow[pk];
    
    try {
      const res = await fetchWithAuth(`${API_URL}/api/db/tables/${selectedTable}/rows/${pk}/${pkVal}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData)
      });
      if (res.ok) {
        showStatus('success', 'Registro atualizado!');
        setIsEditModalOpen(false);
        fetchRows(pagination.page);
      } else {
        const error = await res.json();
        showStatus('error', error.error || 'Erro ao atualizar registro');
      }
    } catch (err) {
      showStatus('error', 'Erro na requisição.');
    }
  };

  const handleDelete = async () => {
    const pk = primaryKeys[0] || 'id';
    const pkVal = currentRow[pk];
    
    try {
      const res = await fetchWithAuth(`${API_URL}/api/db/tables/${selectedTable}/rows/${pk}/${pkVal}`, {
        method: 'DELETE'
      });
      if (res.ok) {
        showStatus('success', 'Registro removido!');
        setIsDeleteModalOpen(false);
        fetchRows(pagination.page);
      } else {
        showStatus('error', 'Erro ao deletar registro');
      }
    } catch (err) {
      showStatus('error', 'Erro na requisição.');
    }
  };

  const showStatus = (type, message) => {
    setStatus({ type, message });
    setTimeout(() => setStatus({ type: '', message: '' }), 5000);
  };

  const openEdit = (row) => {
    setCurrentRow(row);
    // Build initial form data excluding PK if possible, or just build all
    const initialForm = {};
    columns.forEach(col => {
      initialForm[col.column_name] = row[col.column_name];
    });
    setFormData(initialForm);
    setIsEditModalOpen(true);
  };

  const openAdd = () => {
    const initialForm = {};
    columns.forEach(col => {
      // Don't include auto-increment or default columns by default if empty
      if (col.column_default === null) {
        initialForm[col.column_name] = '';
      }
    });
    setFormData(initialForm);
    setIsAddModalOpen(true);
  };

  const handleInputChange = (colName, value, type) => {
    let finalValue = value;
    if (type === 'jsonb' || type === 'json') {
      try {
        // Only try to parse if it's not empty and looks like JSON
        if (value.trim()) {
          finalValue = JSON.parse(value);
        }
      } catch (e) {
        // Keep as string while typing, will validation on submit
      }
    }
    setFormData(prev => ({ ...prev, [colName]: finalValue }));
  };

  const renderValue = (val, col = null, row = null) => {
    if (val === null && (!col || col.data_type !== 'boolean')) return <span className="text-gray-600 italic">null</span>;
    if (typeof val === 'object' && val !== null) return <code className="text-[10px] bg-white/5 p-1 rounded whitespace-pre-wrap">{JSON.stringify(val, null, 2)}</code>;
    if (typeof val === 'boolean' || (col && col.data_type === 'boolean')) {
      const isTrue = val === true;
      return (
        <div
          onClick={(e) => {
            e.stopPropagation();
            handleToggleBoolean(row, col.column_name, isTrue);
          }}
          className={`w-10 h-5 rounded-full relative transition-all duration-300 cursor-pointer ${isTrue ? 'bg-primary' : 'bg-white/10'}`}
        >
          <div className={`absolute top-1 w-3 h-3 rounded-full bg-white transition-all duration-300 ${isTrue ? 'left-6' : 'left-1'}`} />
          </div>
        );
      }
      return String(val);
  };

  // If not superadmin, render a disabled view with lock icon and modal
  if (!userIsSuperAdmin) {
    return (
      <div className="relative min-h-screen">
        {/* Visual lock (kept as in design) */}
        <div className="flex items-center justify-center h-full opacity-30">
          <Lock className="w-12 h-12 text-primary" />
        </div>
        {showAccessModal && (
          <AlertModal
            title="Acesso Restrito"
            message="Somente superadmins podem abrir o banco de dados."
            onClose={() => setShowAccessModal(false)}
          />
        )}
      </div>
    );
  }
  return (
    <>
      {/* Warning modal for superadmin */}
      {showWarningModal && (
        <AlertModal
          title="Aviso"
          message="É arriscado mexer aqui se não souber o que está fazendo."
          onClose={() => setShowWarningModal(false)}
        />
      )}
      <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <header className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-white/5 pb-6">
        <div>
          <h1 className="text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-white to-gray-400">Banco de Dados</h1>
          <p className="text-textMuted mt-1">Explorador de tabelas e gerenciamento direto de dados.</p>
        </div>
        <button 
          onClick={openAdd}
          className="flex items-center gap-2 px-6 py-2.5 bg-primary text-secondary rounded-xl font-bold shadow-lg shadow-primary/20 hover:scale-105 active:scale-95 transition-all"
        >
          <Plus className="w-5 h-5" /> Adicionar Registro
        </button>
      </header>

      {/* STATUS BANNER */}
      {status.message && (
        <div className={`p-4 rounded-xl flex items-center gap-3 animate-in slide-in-from-top-2 ${
          status.type === 'success' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' : 'bg-red-500/10 text-red-400 border border-red-500/20'
        }`}>
          {status.type === 'success' ? <CheckCircle2 className="w-5 h-5" /> : <AlertCircle className="w-5 h-5" />}
          <span className="font-medium">{status.message}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* SIDEBAR: TABELAS */}
        <div className="lg:col-span-3 space-y-4">
          <div className="glass-panel p-4 rounded-3xl border border-white/5">
            <h3 className="text-xs font-bold text-textMuted uppercase tracking-widest px-2 mb-4">Tabelas Disponíveis</h3>
            <div className="space-y-1">
              {tables.map(table => (
                <button
                  key={table}
                  onClick={() => setSelectedTable(table)}
                  className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all ${
                    selectedTable === table 
                    ? 'bg-primary/10 text-primary border border-primary/20 shadow-lg' 
                    : 'text-textMuted hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <TableIcon className="w-4 h-4" />
                  <span className="text-sm font-medium">{table}</span>
                  {selectedTable === table && <ArrowRight className="w-3 h-3 ml-auto" />}
                </button>
              ))}
            </div>
          </div>
          
          <div className="glass-panel p-6 rounded-3xl border border-white/5 bg-primary/5">
            <div className="flex items-center gap-2 text-primary mb-2">
              <SearchCode className="w-4 h-4" />
              <span className="text-xs font-bold uppercase tracking-wider">Info</span>
            </div>
            <p className="text-xs text-textMuted leading-relaxed">
              Você está acessando a tabela <strong>{selectedTable}</strong>. Alterações aqui são refletidas imediatamente no sistema. Use com cautela.
            </p>
          </div>
        </div>

        {/* MAIN: DATA VIEW */}
        <div className="lg:col-span-9 space-y-4 min-w-0">
          <div className="glass-panel rounded-3xl border border-white/5 shadow-2xl flex flex-col max-h-[calc(100vh-300px)]">
            <div className="overflow-auto flex-1">
              <table className="w-full text-left text-sm border-separate border-spacing-0">
                <thead className="bg-[#1a1d24] text-textMuted whitespace-nowrap sticky top-0 z-10 shadow-sm">
                  <tr>
                    {columns.map(col => (
                      <th key={col.column_name} className="px-6 py-4 font-medium">
                        <div className="flex flex-col">
                          <span className="text-white text-xs">{col.column_name}</span>
                          <span className="text-[10px] text-primary/50 font-mono lowercase">{col.data_type}</span>
                        </div>
                      </th>
                    ))}
                    <th className="px-6 py-4 font-medium text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2a2e37]/50">
                  {loading ? (
                    <tr>
                      <td colSpan={columns.length + 1} className="px-6 py-12 text-center">
                        <div className="flex flex-col items-center gap-3 text-textMuted">
                          <RefreshCw className="w-8 h-8 animate-spin text-primary" />
                          <p>Carregando dados...</p>
                        </div>
                      </td>
                    </tr>
                  ) : data.length > 0 ? data.map((row, idx) => (
                    <tr key={idx} className="hover:bg-white/5 transition-all">
                      {columns.map(col => (
                        <td key={col.column_name} className="px-6 py-4 max-w-[200px] truncate">
                          {renderValue(row[col.column_name], col, row)}
                        </td>
                      ))}
                      <td className="px-6 py-4">
                        <div className="flex justify-end gap-2">
                          <button 
                            onClick={() => openEdit(row)}
                            className="p-2 bg-white/5 hover:bg-primary/20 text-textMuted hover:text-primary rounded-lg transition-all"
                            title="Editar"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button 
                            onClick={() => { setCurrentRow(row); setIsDeleteModalOpen(true); }}
                            className="p-2 bg-white/5 hover:bg-red-500/20 text-textMuted hover:text-red-400 rounded-lg transition-all"
                            title="Excluir"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )) : (
                    <tr>
                      <td colSpan={columns.length + 1} className="px-6 py-12 text-center text-textMuted italic">
                        Nenhum registro encontrado nesta tabela.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            
            {/* PAGINATION */}
            {pagination.totalPages > 1 && (
              <div className="px-6 py-4 bg-white/2 border-t border-white/5 flex items-center justify-between">
                <span className="text-xs text-textMuted">
                  Página {pagination.page} de {pagination.totalPages} ({pagination.total} total)
                </span>
                <div className="flex gap-2">
                  <button 
                    disabled={pagination.page === 1}
                    onClick={() => fetchRows(pagination.page - 1)}
                    className="p-1.5 bg-white/5 border border-white/10 rounded-lg disabled:opacity-30 hover:bg-white/10"
                  >
                    <ChevronLeft className="w-4 h-4 text-white" />
                  </button>
                  <button 
                    disabled={pagination.page === pagination.totalPages}
                    onClick={() => fetchRows(pagination.page + 1)}
                    className="p-1.5 bg-white/5 border border-white/10 rounded-lg disabled:opacity-30 hover:bg-white/10"
                  >
                    <ChevronRight className="w-4 h-4 text-white" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* MODAL: ADD / EDIT */}
      {(isAddModalOpen || isEditModalOpen) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-300">
          <div className="glass-panel w-full max-w-2xl p-8 rounded-3xl border border-white/10 shadow-2xl space-y-6 animate-in zoom-in-95 duration-200 overflow-y-auto max-h-[90vh]">
            <div className="flex justify-between items-start">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 bg-primary/20 rounded-2xl flex items-center justify-center">
                  <SettingsIcon className="w-6 h-6 text-primary" />
                </div>
                <div>
                  <h3 className="text-xl font-bold text-white">
                    {isEditModalOpen ? 'Editar Registro' : 'Novo Registro'}
                  </h3>
                  <p className="text-sm text-textMuted uppercase tracking-widest font-bold">
                    Tabela: {selectedTable}
                  </p>
                </div>
              </div>
              <button 
                onClick={() => { setIsAddModalOpen(false); setIsEditModalOpen(false); }}
                className="p-2 hover:bg-white/10 rounded-full text-textMuted"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            <form onSubmit={isEditModalOpen ? handleUpdate : handleCreate} className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {columns.map(col => {
                  const isPK = primaryKeys.includes(col.column_name);
                  const type = col.data_type;
                  const val = formData[col.column_name];

                  return (
                    <div key={col.column_name} className={type.includes('json') ? 'md:col-span-2 space-y-2' : 'space-y-2'}>
                      <label className="text-xs font-bold text-textMuted uppercase tracking-wider flex items-center justify-between">
                        {col.column_name}
                        {isPK && <span className="text-[10px] bg-primary/20 text-primary px-1.5 py-0.5 rounded">PK</span>}
                      </label>
                      
                      {type.includes('json') ? (
                        <textarea
                          rows={4}
                          value={typeof val === 'object' ? JSON.stringify(val, null, 2) : val || ''}
                          onChange={(e) => handleInputChange(col.column_name, e.target.value, type)}
                          placeholder='{"key": "value"}'
                          className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-white font-mono text-sm focus:outline-none focus:border-primary/50 transition-all resize-none"
                        />
                      ) : type === 'boolean' ? (
                        <div 
                          onClick={() => handleInputChange(col.column_name, !val, type)}
                          className={`flex items-center gap-3 p-4 rounded-xl border transition-all cursor-pointer ${
                            val ? 'bg-primary/10 border-primary/40 text-primary' : 'bg-white/5 border-white/10 text-textMuted'
                          }`}
                        >
                          <div className={`w-5 h-5 rounded border flex items-center justify-center transition-all ${
                            val ? 'bg-primary border-primary' : 'bg-white/10 border-white/20'
                          }`}>
                            {val && <CheckCircle2 className="w-3.5 h-3.5 text-secondary" />}
                          </div>
                          <span className="text-sm font-bold uppercase tracking-wider">
                            {val ? 'Ativado (Aparece no Bot)' : 'Desativado (Oculto no Bot)'}
                          </span>
                        </div>
                      ) : (
                        <input
                          type={type.includes('int') || type.includes('num') ? 'number' : 'text'}
                          value={val || ''}
                          disabled={isEditModalOpen && isPK}
                          onChange={(e) => handleInputChange(col.column_name, e.target.value, type)}
                          className={`w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-white focus:outline-none focus:border-primary/50 transition-all ${isPK && isEditModalOpen ? 'opacity-50 cursor-not-allowed' : ''}`}
                        />
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex gap-3 pt-4">
                <button 
                  type="button"
                  onClick={() => { setIsAddModalOpen(false); setIsEditModalOpen(false); }}
                  className="flex-1 px-6 py-3 bg-white/5 text-white rounded-xl font-bold border border-white/5 hover:bg-white/10 transition-all"
                >
                  Cancelar
                </button>
                <button 
                  type="submit"
                  className="flex-1 px-6 py-3 bg-primary text-secondary rounded-xl font-bold shadow-lg shadow-primary/20 hover:scale-[1.02] active:scale-95 transition-all"
                >
                  {isEditModalOpen ? 'Salvar Alterações' : 'Criar Registro'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: DELETE CONFIRM */}
      {isDeleteModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-300">
          <div className="glass-panel w-full max-w-sm p-8 rounded-3xl border border-white/10 shadow-2xl space-y-6 animate-in zoom-in-95 duration-200 text-center">
            <div className="w-16 h-16 bg-red-500/20 rounded-full flex items-center justify-center mx-auto mb-4">
              <Trash2 className="w-8 h-8 text-red-400" />
            </div>
            <h3 className="text-xl font-bold text-white">Excluir Registro?</h3>
            <p className="text-sm text-textMuted">
              Esta ação é permanente e não pode ser desfeita. Deseja realmente remover este item da tabela <strong>{selectedTable}</strong>?
            </p>
            <div className="flex gap-3 pt-2">
              <button 
                onClick={() => setIsDeleteModalOpen(false)}
                className="flex-1 px-6 py-3 bg-white/5 text-white rounded-xl font-bold border border-white/5 hover:bg-white/10 transition-all"
              >
                Cancelar
              </button>
              <button 
                onClick={handleDelete}
                className="flex-1 px-6 py-3 bg-red-500 text-white rounded-xl font-bold shadow-lg shadow-red-500/20 hover:scale-[1.02] active:scale-95 transition-all"
              >
                Excluir
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  </>
  );
}
