import React, { useState, useEffect } from 'react';
import { Image, Plus, Trash2, Save, MoveUp, MoveDown, Eye, EyeOff, Upload } from 'lucide-react';
import { API_URL, fetchWithAuth } from '../api';

export default function Gallery() {
    const [cortes, setCortes] = useState([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        fetchCortes();
    }, []);

    const fetchCortes = async () => {
        try {
            const res = await fetchWithAuth(`${API_URL}/api/gallery/cortes`);
            const data = await res.json();
            setCortes(Array.isArray(data) ? data.sort((a, b) => (a.ordem || 0) - (b.ordem || 0)) : []);
        } catch (err) {
            console.error('Erro ao carregar galeria:', err);
        } finally {
            setLoading(false);
        }
    };

    const handleAdd = () => {
        const nextId = cortes.length > 0 ? Math.max(...cortes.map(c => c.id)) + 1 : 1;
        const newCorte = {
            id: nextId,
            nome: 'Novo Estilo',
            descricao: 'Descrição breve do corte...',
            imagem_url: '',
            ordem: cortes.length + 1,
            ativo: true
        };
        setCortes([...cortes, newCorte]);
    };

    const handleRemove = (id) => {
        setCortes(cortes.filter(c => c.id !== id));
    };

    const handleToggle = (id) => {
        setCortes(cortes.map(c => c.id === id ? { ...c, ativo: !c.ativo } : c));
    };

    const handleChange = (id, field, value) => {
        setCortes(cortes.map(c => c.id === id ? { ...c, [field]: value } : c));
    };

    const handleImageChange = (id, e) => {
        const file = e.target.files[0];
        if (!file) return;

        if (file.size > 500 * 1024) {
            alert('Imagem muito pesada! Máximo 500KB.');
            return;
        }

        const reader = new FileReader();
        reader.onloadend = () => {
            setCortes(cortes.map(c => c.id === id ? { 
                ...c, 
                newImageBase64: reader.result,
                tempUrl: reader.result 
            } : c));
        };
        reader.readAsDataURL(file);
    };

    const move = (index, direction) => {
        const newCortes = [...cortes];
        const targetIndex = index + direction;
        if (targetIndex < 0 || targetIndex >= cortes.length) return;
        
        [newCortes[index], newCortes[targetIndex]] = [newCortes[targetIndex], newCortes[index]];
        
        // Atualiza ordens
        const updated = newCortes.map((c, i) => ({ ...c, ordem: i + 1 }));
        setCortes(updated);
    };

    const handleSave = async () => {
        setSaving(true);
        try {
            const res = await fetchWithAuth(`${API_URL}/api/gallery/cortes`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ cortes })
            });
            const data = await res.json();
            if (data.success) {
                alert('Galeria salva com sucesso!');
                setCortes(data.cortes);
            }
        } catch (err) {
            alert('Erro ao salvar galeria');
        } finally {
            setSaving(false);
        }
    };

    const getImageUrl = (url) => {
        if (!url) return '';
        if (url.startsWith('data:')) return url;
        return `${API_URL.replace('/api', '')}${url}`;
    };

    if (loading) return <div className="p-8 text-center text-textMuted text-lg animate-pulse">Carregando galeria...</div>;


    return (
        <div className="space-y-6">
            <header className="flex items-center justify-between">
                <div>
                    <h1 className="text-3xl font-bold bg-gradient-to-r from-primary to-emerald-400 bg-clip-text text-transparent">
                        Galeria de Cortes
                    </h1>
                    <p className="text-textMuted">Exiba os melhores estilos para seus clientes no WhatsApp.</p>
                </div>
                <div className="flex gap-3">
                    <button 
                        onClick={handleAdd}
                        disabled={cortes.length >= 10}
                        className="btn-secondary flex items-center gap-2"
                    >
                        <Plus size={18} /> Adicionar Corte
                    </button>
                    <button 
                        onClick={handleSave}
                        disabled={saving}
                        className="btn-primary flex items-center gap-2"
                    >
                        {saving ? 'Gravando...' : <><Save size={18} /> Salvar Alterações</>}
                    </button>
                </div>
            </header>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {cortes.map((corte, index) => (
                    <div 
                        key={corte.id} 
                        className={`glass-panel p-4 flex flex-col gap-4 border-2 transition-all ${corte.ativo ? 'border-transparent' : 'border-dashed border-red-500/30 opacity-60'}`}
                    >
                        <div className="relative group aspect-square rounded-xl overflow-hidden bg-white/5 border border-white/10">
                            {(corte.imagem_url || corte.tempUrl) ? (
                                <img 
                                    src={corte.tempUrl || `${(import.meta.env.VITE_API_URL || '/api').replace('/api', '')}${corte.imagem_url}`}
                                    className="w-full h-full object-cover" 
                                    alt={corte.nome} 
                                />
                            ) : (
                                <div className="w-full h-full flex flex-col items-center justify-center text-textMuted gap-2">
                                    <Image size={48} className="opacity-20" />
                                    <span className="text-xs">Sem Imagem</span>
                                </div>
                            )}
                            
                            <label className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 flex flex-col items-center justify-center cursor-pointer transition-opacity text-white text-sm gap-2">
                                <Upload size={24} />
                                Alterar Foto
                                <input type="file" className="hidden" accept="image/*" onChange={(e) => handleImageChange(corte.id, e)} />
                            </label>

                            <div className="absolute top-2 right-2 flex gap-1">
                                <button 
                                    onClick={() => handleToggle(corte.id)}
                                    className={`p-1.5 rounded-lg shadow-lg ${corte.ativo ? 'bg-emerald-500 text-white' : 'bg-red-500 text-white'}`}
                                >
                                    {corte.ativo ? <Eye size={16} /> : <EyeOff size={16} />}
                                </button>
                            </div>
                        </div>

                        <div className="space-y-3">
                            <input 
                                type="text"
                                value={corte.nome}
                                onChange={(e) => handleChange(corte.id, 'nome', e.target.value)}
                                className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-white font-semibold focus:border-primary outline-none"
                                placeholder="Nome do estilo..."
                            />
                            <textarea 
                                value={corte.descricao}
                                onChange={(e) => handleChange(corte.id, 'descricao', e.target.value)}
                                className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm text-textMuted h-20 resize-none focus:border-primary outline-none"
                                placeholder="Descreva o corte para o cliente..."
                            />
                        </div>

                        <div className="flex items-center justify-between mt-auto pt-4 border-t border-white/5">
                            <div className="flex gap-1">
                                <button 
                                    onClick={() => move(index, -1)}
                                    disabled={index === 0}
                                    className="p-1.5 hover:bg-white/10 rounded-lg text-textMuted disabled:opacity-20"
                                >
                                    <MoveUp size={18} />
                                </button>
                                <button 
                                    onClick={() => move(index, 1)}
                                    disabled={index === cortes.length - 1}
                                    className="p-1.5 hover:bg-white/10 rounded-lg text-textMuted disabled:opacity-20"
                                >
                                    <MoveDown size={18} />
                                </button>
                            </div>

                            <button 
                                onClick={() => handleRemove(corte.id)}
                                className="p-2 text-red-400 hover:bg-red-400/10 rounded-lg transition-colors"
                            >
                                <Trash2 size={18} />
                            </button>
                        </div>
                    </div>
                ))}

                {cortes.length === 0 && !loading && (
                    <div className="col-span-full py-20 flex flex-col items-center gap-4 border-2 border-dashed border-white/10 rounded-3xl">
                        <Image size={64} className="text-textMuted opacity-20" />
                        <div className="text-center">
                            <h3 className="text-xl font-semibold text-white">Sua galeria está vazia</h3>
                            <p className="text-textMuted">Comece adicionando os melhores cortes da sua barbearia.</p>
                        </div>
                        <button onClick={handleAdd} className="btn-primary mt-4 flex items-center gap-2">
                            <Plus size={18} /> Adicionar Primeiro Corte
                        </button>
                    </div>
                )}
            </div>
            
            <div className="glass-panel p-6 border-l-4 border-primary bg-primary/5">
                <h4 className="font-semibold text-primary mb-1">Dica do Barbeiro Inteligente 💡</h4>
                <p className="text-sm text-textMuted leading-relaxed">
                    Você pode cadastrar quantos cortes quiser, mas o Robô enviará apenas os <b>5 primeiros cortes marcados como ativos</b>. 
                    Mantenha sempre os estilos mais populares no topo da lista para aumentar sua conversão de agendamentos!
                </p>
            </div>
        </div>
    );
}
